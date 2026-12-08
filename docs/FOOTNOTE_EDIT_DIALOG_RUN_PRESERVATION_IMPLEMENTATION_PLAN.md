# 각주 본문 편집 다이얼로그 고도화(런 보존 편집) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 텍스트 편집 다이얼로그에서 각주 본문 편집 시 **인라인 런(문자 스타일·원자 토큰)이 보존되는 편집** — 변경된 범위만 스플라이스하고 나머지 런은 원본 참조 유지
> **대상 패키지:** `packages/layout-element`(신규 순수 헬퍼 + edit 배럴 노출), `packages/layout-editor`(다이얼로그 연결)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) WU-NOTE-3 · [`docs/LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md`](./LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md)(`endnote.setContent` 선결 관계) · `packages/layout-element/src/edit/run-map.ts`(2026-12-08 원자 토큰 패치 포함)
> **상태:** 2026-12-08 검증 시 문서화된 제2 한계(각주 본문 편집 = 클릭→다이얼로그, 평문 저장)의 해소 계획. **InDesign식 인컨텍스트 편집(각주 본문을 스토리 흐름의 편집 표면으로 통합)은 별도 대형 기능으로 본 계획 범위 밖** — 본 계획은 다이얼로그 고도화까지.
> **전제:** `packages/layout-element` `pnpm build`(dist)는 승인 필요 — edit 배럴에 run-map 노출이 추가되기 때문.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **중복 구현 금지(최우선)**: 스플라이스 수학은 `packages/layout-element/src/edit/run-map.ts`의 기존 유틸을 **전부 재사용**한다. 새 run 맵·스타일 해석·평문 매핑을 작성하지 않는다:
   - `inlineToPlain(content)` → `{ text, runMap }` — 평문과 런 맵
   - `deleteTextFromInline(content, start, length)` · `insertTextIntoInline(content, offset, text)` — **타이핑 경로와 동일 조합**(text-edit-controller의 `_applyTyping` 조합)으로, 컨텐츠 단계에서 런 경계 스플라이스·경계 스타일 승계가 이미 구현되어 있다
   - `spliceParagraphBlocks(paragraphs, plainBefore, start, deleteLen, insertText)` — `\n` 문단 블록 스플라이스
   - (참고) `spliceRunMapWithRemovedTokens` — 원자 토큰 경계 클린 삭제가 필요해지는 확장용 예비(이 계획 범위에서는 위 3개 조합으로 충분하다 — 컨트롤러 타이핑과 동일 조합)
2. **엔진-우선**: 스플라이스 헬퍼는 `packages/layout-element/src/edit/`에 DOM-free로 두고(문자열+런만 접지), 다이얼로그는 결과를 소비만 한다. React/앱 계층에 런 조작 금지.
3. **무변경 보존**: `nextText === prevText`이면 반드시 `null` 반환(입력 `content` 배열 **원본 참조 유지**) — 기존 `footnote-edit-dialog.tsx`의 무변경 가드(2026-12-08 추가)는 이 `null`로 교체해 일관화한다.
4. **RULES.md**: type-first·arrow-first·조건부 스프레드·`any` 금지·명시적 반환 타입. 배럴 규약은 `src/edit/index.ts`에 `export * from "./run-map";` 한 줄 추가로 충분(형제 모듈 일괄 집계 — 기존 패턴).
5. **검증 명령**: `packages/layout-element` `pnpm tsc --noEmit` + `pnpm vitest run` + `pnpm build`(**승인**, 배럴 변경이 dist에 반영돼야 layout-editor가 신규 헬퍼를 임포트 가능). `packages/layout-editor` `pnpm tsc --noEmit` + `pnpm vitest run`. 커밋은 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- `packages/layout-editor/src/components/dialog/footnote-edit-dialog.tsx` — footnote 전용: `useMemo`로 `pageData.footnotes`에서 노트 조회, `text` 상태에 **평문**(런 `content` 이어붙임), `handleSave`는 `text === currentPlain`이면 닫기(무변경 가드), 그 외 `updateFootnoteContent(footnoteId, text)` — 이 때 **런 정보 전부 소실**.
- `EditManager.updateFootnoteContent(id, content)`(`src/edit/edit-manager.ts`) — 1 커밋 변이. 미주용 `updateEndnoteContent`은 없음 → [`LONG_DOC_AGENT_INVERSE_OPS` 계획](./LONG_DOC_AGENT_INVERSE_OPS_IMPLEMENTATION_PLAN.md) WU-1에서 신규追加 예정(이 계획 WU-C에서 소비).
- `NoteItemData = { id, content: string | (string | TextInlineData)[], paragraphs?: ParagraphBlockStyle[] }`.
- `run-map.ts`는 `src/edit/` 소속이며 `edit/index.ts` 배럴은 `export * from "./find-replace"` 등 형제 모듈은 집계하되 **run-map은 타입만 노출**(`export type { NumericInlineMetricField }`).
- 패키지 진입점 `src/index.ts`는 `export * from "./edit"`(1:5) — 즉 edit 배럴에 노출된 심벌은 `layout-element`(및 `/react`)로 layout-editor에서 임포트 가능.

---

## 2. 목표 (완료 판정 기준)

- **G1**: 본문 편집에서 변경되지 않은 인라인 런은 **원본 객체 보존**(문자 스타일·characterStyleName·variable 등 유지).
- **G2**: 런 경계 밖에서의 타이핑은 타이핑 컨트롤러와 동일하게 **경계 런의 스타일을 승계**받아 삽입된다(붙여넣기 스타일 기대치와 일관).
- **G3**: 각주 참조 토큰(`footnoteId` 런)이 편집 경계와 겹치면 **토큰은 원자적으로 제거/유지**된다(부분 스플라이스 금지). (참조 토큰은 노트 본문에 존재하지 않는 것이 정상이므로 실전에서는 보통 미해당 — 안전망으로 규정)
- **G4**: `\n`을 넣거나 지우면 `paragraphs` 블록이 기존 `spliceParagraphBlocks` 규약으로 스플라이스된다(문단 스타일 보존).
- **G5**: 미주 편집 경로도 동일 헬퍼를 쓴다(`EndnoteSetContent`/`updateEndnoteContent` — 역연산 계획 WU-1 선결).

---

## 3. WU-A — 순수 스플라이스 헬퍼 (`packages/layout-element`)

**파일:**
- [NEW] `packages/layout-element/src/edit/note-content-splice.ts`
- [MODIFY] `packages/layout-element/src/edit/index.ts` (배럴: `export * from "./run-map";` + `export * from "./note-content-splice";` 추가)

```ts
/**
 * 각주/미주 본문을 평문 편집 결과로 스플라이스한다.
 * 변경 범위만 insert/delete하고 나머지 런은 원본 참조를 유지한다 (타이핑 조합 재사용).
 */
export const spliceNoteContent = (
  note: { content: string | (string | TextInlineData)[]; paragraphs?: ParagraphBlockStyle[] },
  nextText: string,
): { content: string | (string | TextInlineData)[]; paragraphs?: ParagraphBlockStyle[] } | null => {
  const { text: prevPlain } = inlineToPlain(
    Array.isArray(note.content) ? note.content : [note.content],
  );
  if (prevPlain === nextText) return null;

  // 첫/마지막 공통 접두·접미 산출 (로컬 순수 로직 — O(n))
  let prefix = 0;
  const maxPrefix = Math.min(prevPlain.length, nextText.length);
  while (prefix < maxPrefix && prevPlain[prefix] === nextText[prefix]) prefix++;
  let suffix = 0;
  const maxSuffix = Math.min(prevPlain.length - prefix, nextText.length - prefix);
  while (
    suffix < maxSuffix &&
    prevPlain[prevPlain.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
  ) suffix++;

  const delStart = prefix;
  const delLen = prevPlain.length - prefix - suffix;
  const insertText = nextText.slice(prefix, nextText.length - suffix);

  const base = Array.isArray(note.content) ? note.content : [note.content];
  const afterDelete =
    delLen > 0 ? deleteTextFromInline(base, delStart, delLen) : base;
  const nextContent =
    insertText.length > 0
      ? insertTextIntoInline(afterDelete, delStart, insertText)
      : afterDelete;

  const paragraphsChanged =
    countNewlines(prevPlain) !== countNewlines(nextText);
  const nextParagraphs =
    paragraphsChanged && note.paragraphs
      ? spliceParagraphBlocks(note.paragraphs, prevPlain, delStart, delLen, insertText)
      : note.paragraphs;

  return {
    content: nextContent,
    ...(nextParagraphs !== undefined && { paragraphs: nextParagraphs }),
  };
};

const countNewlines = (s: string): number => {
  let n = 0;
  for (const ch of s) if (ch === "\n") n++;
  return n;
};
```

- **`spliceParagraphBlocks`의 4인자 순서는 기존 export**(run-map.ts 1140행 근처)와 동일해야 한다 — 구현 전 시그니처 확인(`(paragraphs, plainBefore, start, deleteLen, insertText)`).
- 반환 `paragraphs`가 빈 배열이 되는 케이스(모든 문단 제거)도 그대로 반영(`[]`는 유효).

### 3.1 검증

- [NEW] `packages/layout-element/src/edit/note-content-splice.test.ts`:
  1. 미변경 → `null`(원본 참조 동일성 포함).
  2. 중간 삽입: `["가"]`, `"중간", { content: "볼드", textInlineStyle: { fontWeight: 700 } }`, `"다"]` 본문에서 뒤쪽 평문을 편집 → 진한 런 원본 객체 유지(`toBe` 참조 단언).
  3. 런 경계 승계: 일반 평문 끝에 삽입 → 삽입 텍스트가 일반 스타일로 들어가고 기존 런 불변(G2).
  4. 원자 경계: `{ content: SENTINEL, footnoteId: "fn-1" }` 런을 관통하는 범위 삭제 → 토큰 **통째로 제거**(부분 스플라이스 없음 — G3; run-map 원자 규약 재확인).
  5. `\n` 삽입/삭제 시 `paragraphs` 스플라이스(문단 스타일 보존).

---

## 4. WU-B — 다이얼로그 연결 (`packages/layout-editor`)

**파일:**
- [MODIFY] `packages/layout-editor/src/components/dialog/footnote-edit-dialog.tsx`
- [MODIFY] `packages/layout-editor/src/components/dialog/long-doc-ui.test.tsx`

변경:

```tsx
const handleSave = (): void => {
  if (!footnoteId || !note) return;
  const spliced = spliceNoteContent(note, text);
  if (spliced === null) {
    onOpenChange(false); // 무변경 — 입력 content 배열 원본 유지
    return;
  }
  editManager?.updateFootnoteContent(
    footnoteId,
    spliced.content,
    ...(spliced.paragraphs !== undefined ? [{ paragraphs: spliced.paragraphs }] : []),
  );
  onOpenChange(false);
};
```

- `EditManager.updateFootnoteContent` 시그니처 확장(기존 `updateFootnoteContent(id, content)`에 3번째 선택 인자 `paragraphs?: ParagraphBlockStyle[]`):
  ```ts
  updateFootnoteContent(
    footnoteId: string,
    content: string | (string | TextInlineData)[],
    paragraphs?: ParagraphBlockStyle[],
  ): boolean
  ```
  — paragraphs가 전달되고 현재 노트의 `paragraphs`와 다를 때만 `{ ...f, paragraphs }` 반영(전달 없으면 기존 참조 유지 — omit-when-unchanged).
- `spliceNoteContent` 임포트: `import { spliceNoteContent } from 'layout-element';`
- 기존 무변경 가드(직접 plain 비교)는 splice의 `null` 반환으로 일원화한다.

### 4.1 검증

- [MODIFY] `packages/layout-editor/src/components/dialog/long-doc-ui.test.tsx`:
  1. 리치 노트(content에 굵은 런 포함)로 `FootnoteEditDialog` 렌더 → textarea 값이 평문(런 이어붙임) → 텍스트 편집 후 저장 → `updateFootnoteContent` 호출 인자가 **변경되지 않은 런을 원본 보존**하는지(jsdom에서 배열 깊은 비교 + 원본 참조 단언).
  2. 무변경 저장 → update 호출 없음.

---

## 5. WU-C (선택) — 미주 본문 편집 지원

- [선행] `LONG_DOC_AGENT_INVERSE_OPS` 계획 WU-1의 `EditManager.updateEndnoteContent(id, content, paragraphs?)`(동일 paragraphs 확장 + `syncEndnoteStories`).
- 다이얼로그에 `noteKind: 'footnote' | 'endnote'` prop 추가, `pageData.endnotes` 조회로 확장, `handleSave`가 kind에 따라 `updateFootnoteContent`/`updateEndnoteContent` 호출.
- `layout-editor.tsx`의 `footnote-click` 연결은 각주 블록만 제공하므로, 미주 편집 진입점은 옵션 다이얼로그 쪽 목록 클릭 등 UX 지정이 필요 — **지정되기 전까지 구현 보류**(본 계획의 WU-C는 헬퍼·매서드까지만 범위).

## 6. 위험 및 금지 사항

- **금지**: `insertTextIntoInline`/`deleteTextFromInline`의 동작 변경(기존 타이핑 경로가 의존), 새 run 맵 구현, React 컴포넌트에서 런 직접 조작, `text` 상태를 런 배열로 만들기(평문 textarea 유지 — G의 핵심), 배럴에 run-map 노출 없이 layout-editor에서 심바 경로 임포트(deep import 금지).
- 런 승계 기대치는 **컨트롤러 타이핑과 일치**해야 한다(같은 조합 사용이 보장) — 3.1-3 케이스가 이를 고정한다.
- `dist` 재빌드 전 layout-editor 빌드는 신규 헬퍼를 못 찾는다 — 순서: layout-element 수정·테스트 → **승인 후 build** → layout-editor 수정·테스트.

## 7. 완료 체크리스트

1. [ ] `packages/layout-element` tsc 0 → vitest 전체 통과(note-content-splice 5케이스 포함) → **승인 후 `pnpm build`**
2. [ ] `packages/layout-editor` tsc 0 → vitest 전체 통과(다이얼로그 케이스 포함)
3. [ ] 무변경/스타일 보존/원자 경계/문단 케이스 전부 PASS
4. [ ] 역연산 계획과 중복 없음 확인(`endnote.setContent` op는 역연산 계획 소관, 본 계획은 매서드 확장만 언급)
5. [ ] 커밋은 사용자 명시 요청 시에만
