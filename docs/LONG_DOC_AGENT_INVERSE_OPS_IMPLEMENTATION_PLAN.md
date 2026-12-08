# 장문 기능 에이전트 보상 역연산(op) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 장문(각주/미주/목차/색인/상호 참조/텍스트 앵커) op의 **op 표현 가능 역연산** — 에이전트가 `ApplyResult.inverseOps`를 그대로 배치 재제출하여 op 수준으로 되돌릴 수 있게 한다
> **대상 패키지:** `packages/layout-element`(EditManager), `packages/dto`(op 스키마·tool-catalog), `packages/layout-editor`(editor-commands·테스트)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) · [`packages/dto/src/agent/layout-op.response.ts`](../packages/dto/src/agent/layout-op.response.ts) · [`RULES.md`](../RULES.md) · [`docs/ENGINE.md` §29](../packages/layout-element/docs/ENGINE.md)
> **상태:** 2026-12-08 검증 시 확인된 제3 한계(장문 명령 역연산 미표현)의 해소 계획

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **D-17 계약 불변**: `ApplyResult.inverseOps` 복원의 **정식 경로는 여전히 클라이언트 히스토리 롤백**이다. 이 계획은 역연산이 "기록 전용"에서 **실행 가능**이 되게 할 뿐, 스냅샷 undo(`use-editor-history.ts`, `historyId` 소유권 판정)를 대체하지 않는다. `layout-op.response.ts`의 `inverseOps` 주석을 "audit/trace only" → "executable compensation batch (agent may re-submit); client history rollback remains authoritative (D-17)"로 갱신한다.
2. **근사 구현 금지**: "삭제는 prune에 맡긴다"는 식의 우회 금지. 각 remove op는 **본문 토큰 + 레지스트리를 같은 커밋(1 Undo 스냅샷)에서 함께 제거**한다. `EditManager._commitDocumentMutation` 순수 변이 패턴을 그대로 따른다.
3. **중복 구현 금지**: 토큰 제목 제거는 기존 `_mapInlineItemsInDocument`(edit-manager.ts)를 재사용한다. 번호 재매김은 `_renumberAllNoteTokens`, 미주 스토리 동기화는 `syncEndnoteStories`, 미주 원자 정리는 `syncEndnoteStories` 뒤 필요 시 `pruneOrphanedLongDocEntries` 순서를 유지한다. 새 순회를 작성 금지.
4. **RULES.md 준수**: type-first·arrow-first, `exactOptionalPropertyTypes` 조건부 스프레드, `"any"` 금지, `createLogger` 사용, 배럴 규약(새 op는 `layout-op.schema.ts`에만 정의하고 배럴/카탈로그로 노출).
5. **검증 명령** (각 단계 종료 시 수행, 0 에러 확인):
   - `packages/dto`: `pnpm tsc --noEmit` + `pnpm vitest run`
   - `packages/layout-element`: `pnpm tsc --noEmit` + `pnpm vitest run` + `pnpm build` (dist 재빌드 — **사전 승인 필요**, 승인 없으면 layout-editor/pdf-gen 검증은 미완료로 보고)
   - `packages/layout-editor`: `pnpm tsc --noEmit` + `pnpm vitest run`
6. **커밋 금지**: 사용자 명시 요청 시에만.

---

## 1. 현황 (2026-12-08 기준 확정 사실)

- `packages/layout-editor/src/lib/editor-commands.ts` — 장문 op의 execute 브랜치(행 2899~3054)는 전부 `warnings.push("... inverse is not expressible as ops; client history owns rollback")`만 수행. `inverseOps` 배열(행 1981)은 `frame.move` 등에서만 채워지며 `ApplyResult.inverseOps`로 반환된다(역적용 순서: `unshift` — 배열[0]이 가장 먼저 되돌릴 op).
- `packages/dto/src/agent/layout-op.response.ts` — `ApplyResult = { revision, historyId, appliedOps, inverseOps, warnings, createdIds, deletedIds }`.
- **EditManager에 이미 존재**(`src/edit/edit-manager.ts`): `deleteCrossReference(xrefId)` · `deleteIndexMarker(markerId)` · `deleteIndexMarkersForTopic(topicId)` · `deleteTocStyle(id)` · `deleteCrossReferenceFormat(id)` · `updateFootnoteContent(id, content)` · `updateFootnoteOptions(patch)` · `updateEndnoteOptions(patch)` · `convert*` · `upsertIndexTopicAndInsertMarker` · `_mapInlineItemsInDocument` · `_dropIndexMarkerTokensInDocument` · `_renumberAllNoteTokens`.
- **EditManager에 없음**(이 계획에서 추가): `deleteTextAnchor` · `deleteFootnote` · `deleteEndnote` · `updateEndnoteContent`.
- `layout-op.schema.ts` 행 964: `DESTRUCTIVE_OPS = ["frame.delete", "press", "copy", "requestSave"]`. 제거 계열 신규 op는 여기에 추가해 인간 승인(D-8)을 유지한다.
- `tool-catalog.test.ts` 행 13: `expect(EDITOR_TOOL_SPECS).toHaveLength(53)` — 신규 op 추가 시 갱신.
- `layoutOpTargetIds`(layout-op.schema.ts) — 신규 remove op는 대상 프레임이 없으므로 `[]`.

---

## 2. 역연산 표현 가능성 매트릭스 (이 계획의 산출 범위)

| 원 op | 역연산 | 실행 주체 | 비고 |
|---|---|---|---|
| `anchor.insert` | **`anchor.remove`** (신규) | `EditManager.deleteTextAnchor` (신규) | 크로스 참조가 앵커를 가리키면 `deleteTextAnchor`는 **토큰만 제거하고 레지스트리 남김? NO — 레지스트리에서도 제거**하며, `pruneOrphanedLongDocEntries`와 동일하게 이를 가리키던 `crossReferences`는 유지(unresolved, InDesign 표준) |
| `xref.insert` | **`xref.remove`** (신규) | `EditManager.deleteCrossReference` (기존) | 본문 토큰(stories·페이지·표 셀·tableStories 제거 포함) + 레지스트리 |
| `footnote.insert` | **`footnote.remove`** (신규) | `EditManager.deleteFootnote` (신규) | 토큰 제거 → 재매김 |
| `endnote.insert` | **`endnote.remove`** (신규) | `EditManager.deleteEndnote` (신규) | 토큰 제거 → 재매김 → `syncEndnoteStories` |
| `footnote.setContent` (신규, 선택) | `footnote.setContent(이전 content)` | `updateFootnoteContent` (기존) | execute에서 이전 값을 캡처 |
| `endnote.setContent` (신규) | `endnote.setContent(이전 content)` | `EditManager.updateEndnoteContent` (신규) | 이 문서의 WU-B에서 추가 |
| `index.addMarker` | **`index.removeMarker`** (신규) | `deleteIndexMarker` (기존) | 마커만 제거. `levels` 제공으로 생성된 토픽은 남는다(색인 토픽은 InDesign에서도 독립 엔티티) — 경고 1행 남김 |
| `note.convert` | `note.convert`(반대 방향) | 기존 매서드 | warning 삭제, 역연산 기록 |
| `footnote.setOptions` | `footnote.setOptions(이전 패치)` | 기존 매서드 | execute에서 직전값 캡처 — §4 규칙 참조 |
| `endnote.setOptions` | `endnote.setOptions(이전 패치)` | 기존 매서드 | 동일 |
| `toc.setStyle` | `toc.setStyle(이전 정의)` 또는 **`toc.deleteStyle`** (신규) | `upsertTocStyle`/`deleteTocStyle` (기존) | 이전 정의 존재 여부로 분기 |
| `xref.deleteFormat` (신규, 선택) | **`xref.deleteFormat` → `xref.deleteFormat`으로 복원 불가** — `xref.upsertFormat` (신규) 필요 | | 부분 양방향화: 이 문서 범위에서는 `xref.deleteFormat` 자체가 신규이므로 `upsertCrossReferenceFormat(format)`을 op로도 추가하고 deleteFormat의 역연산은 이전 정의 재업서트로 처리 |
| `toc.generate` / `toc.update` / `index.generate` | 역연산 **미표현 (유지)** | — | 다중 엔티티(스토리+인스턴스+앵커+자동 프레임). 클라이언트 히스토리 롤백 경고 유지 |

역연산이 필요한 원 op가 **동일 배치 내 여러 개**면 `unshift` 규칙(적용 역순)이 자연히 처리한다.

---

## 3. WU-1 — EditManager 신규 매서드 (`packages/layout-element`)

**파일:**
- [MODIFY] `packages/layout-element/src/edit/edit-manager.ts`

### 3.1 `deleteTextAnchor(anchorId)`

```ts
deleteTextAnchor(anchorId: string): boolean {
  return this._commitDocumentMutation((doc) => {
    const existing = doc.textAnchors;
    if (!existing) return null;
    const nextAnchors = existing.filter((a) => a.id !== anchorId);
    if (nextAnchors.length === existing.length) return null;
    const next = this._mapInlineItemsInDocument(doc, (item) =>
      typeof item === "string" || item.textAnchorId !== anchorId ? item : false,
    );
    if (nextAnchors.length > 0) next.textAnchors = nextAnchors;
    else delete next.textAnchors;
    // InDesign 표준: 앵커 삭제 시 이를 가리키던 crossReferences는 유지(unresolved).
    // pruneOrphanedLongDocEntries와 동일 계약이므로 추가 정리 금지.
    return next;
  });
}
```

### 3.2 `deleteFootnote(footnoteId)` / `deleteEndnote(endnoteId)`

```ts
deleteFootnote(footnoteId: string): boolean {
  return this._commitDocumentMutation((doc) => {
    const existing = doc.footnotes;
    if (!existing || !existing.some((f) => f.id === footnoteId)) return null;
    const stripped = this._mapInlineItemsInDocument(doc, (item) =>
      typeof item === "string" || item.footnoteId !== footnoteId ? item : false,
    );
    const nextFootnotes = existing.filter((f) => f.id !== footnoteId);
    const withRegistry: DocumentData = { ...stripped };
    if (nextFootnotes.length > 0) withRegistry.footnotes = nextFootnotes;
    else delete withRegistry.footnotes;
    return this._renumberAllNoteTokens(withRegistry);
  });
}

deleteEndnote(endnoteId: string): boolean {
  // deleteFootnote와 대칭: endnoteId 토큰 제거 + endnotes 필터 + 재매김 + syncEndnoteStories
  return this._commitDocumentMutation((doc) => {
    const existing = doc.endnotes;
    if (!existing || !existing.some((e) => e.id === endnoteId)) return null;
    const stripped = this._mapInlineItemsInDocument(doc, (item) =>
      typeof item === "string" || item.endnoteId !== endnoteId ? item : false,
    );
    const nextEndnotes = existing.filter((e) => e.id !== endnoteId);
    const withRegistry: DocumentData = { ...stripped };
    if (nextEndnotes.length > 0) withRegistry.endnotes = nextEndnotes;
    else delete withRegistry.endnotes;
    const renumbered = this._renumberAllNoteTokens(withRegistry);
    return syncEndnoteStories(renumbered);
  });
}
```

- 토큰 제거로 미주 참조가 모두 사라지면 `syncEndnoteStories`가 빈 `role: 'endnote'` 스토리를 제거한다(기존 계약, byte-identical).
- **주의**: `_mapInlineItemsInDocument`의 `mapItem`에서 `false` 반환 시 해당 항목 생략 — 참조 표시 문자열("1" 등) 런이 통째로 사라지는 것이 의도다(각주 삭제 = 참조 기호 삭제).

### 3.3 `updateEndnoteContent(endnoteId, content)`

```ts
updateEndnoteContent(endnoteId: string, content: string | (string | TextInlineData)[]): boolean {
  return this._commitDocumentMutation((doc) => {
    const ens = doc.endnotes ?? [];
    if (!ens.some((e) => e.id === endnoteId)) return null;
    const next = {
      ...doc,
      endnotes: ens.map((e) => (e.id === endnoteId ? { ...e, content } : e)),
    };
    return syncEndnoteStories(this._renumberAllNoteTokens(next));
  });
}
```

### 3.4 검증

- [NEW] `packages/layout-element/src/edit/long-doc-remove.test.ts`:
  1. `insertCrossReference → deleteCrossReference(created.id)` 후 본문 토큰·레지스트리 소멸(1 커밋 — `documentMutation` 이벤트 1회 단언).
  2. `insertTextAnchor → deleteTextAnchor` 후 `textAnchors` 소멸, 이 앵커를 가리키던 `crossReferences`는 **유지**.
  3. `insertFootnote ×2 → deleteFootnote(첫 번째)` 후 남은 참조가 "1"로 재매김(토큰 `content`에 반영).
  4. `insertEndnote ×1 → deleteEndnote` 후 `role:'endnote'` 스토리 제거(stories에 endnote role 없음).
  5. `updateEndnoteContent` 후 미주 스토리 content 반영 + 번호 유지.
  - 테스트 호스트 구성은 기존 `src/engine/footnote-reflow.test.ts`의 `createAndLayoutDocEngine` 패턴 참조. DOM 요소(`x-layout-document` 트리) 필요 → jsdom 환경(vitest config 없으면 기존 edit-layer 테스트의 문서 마운트 패턴 — `src/edit/thread-empty-frame-focus.test.ts` 상단 참조)으로 `LayoutDocumentElement` 마운트 + `EditManager` 접근.
  - Undo 단일 스냅샷: 각 작업 후 `host.data`와 복원 전 `structuredClone` 비교 불필요 — `documentMutation` 리스너 카운트(1회)로 충분.

---

## 4. WU-2 — DTO 신규 op (`packages/dto`)

**파일:**
- [MODIFY] `packages/dto/src/agent/layout-op.schema.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.ts`
- [MODIFY] `packages/dto/src/agent/layout-op.response.ts` (`inverseOps` 주석 갱신)
- [MODIFY] `packages/dto/src/agent/layout-op.schema.test.ts`
- [MODIFY] `packages/dto/src/agent/tool-catalog.test.ts`

### 4.1 스키마 정의 (정확 코드)

```ts
export const AnchorRemoveOpSchema = z.object({
  op: z.literal("anchor.remove"),
  anchorId: z.string().min(1),
});

export const XrefRemoveOpSchema = z.object({
  op: z.literal("xref.remove"),
  xrefId: z.string().min(1),
});

export const FootnoteRemoveOpSchema = z.object({
  op: z.literal("footnote.remove"),
  footnoteId: z.string().min(1),
});

export const EndnoteRemoveOpSchema = z.object({
  op: z.literal("endnote.remove"),
  endnoteId: z.string().min(1),
});

export const FootnoteSetContentOpSchema = z.object({
  op: z.literal("footnote.setContent"),
  footnoteId: z.string().min(1),
  content: z.string(),
});

export const EndnoteSetContentOpSchema = z.object({
  op: z.literal("endnote.setContent"),
  endnoteId: z.string().min(1),
  content: z.string(),
});

export const IndexRemoveMarkerOpSchema = z.object({
  op: z.literal("index.removeMarker"),
  markerId: z.string().min(1),
});

export const TocDeleteStyleOpSchema = z.object({
  op: z.literal("toc.deleteStyle"),
  tocStyleId: z.string().min(1),
});

export const XrefDeleteFormatOpSchema = z.object({
  op: z.literal("xref.deleteFormat"),
  formatId: z.string().min(1),
});
```

- `LayoutOpSchema` discriminatedUnion에 9개 추가. `layoutOpTargetIds`: 전부 `[]`.
- **Params 스키마**(`tool-catalog.ts`): `export const AnchorRemoveParamsSchema = AnchorRemoveOpSchema.omit({ op: true });` … 9개 동일 패턴.
- **EDITOR_TOOL_SPECS** 추가(이름/게이트):

| tool name | op | paramsSchema | featureGate |
|---|---|---|---|
| `layout.anchor.remove` | `anchor.remove` | AnchorRemoveParamsSchema | crossReferences |
| `layout.xref.remove` | `xref.remove` | XrefRemoveParamsSchema | crossReferences |
| `layout.footnote.remove` | `footnote.remove` | FootnoteRemoveParamsSchema | footnotes |
| `layout.endnote.remove` | `endnote.remove` | EndnoteRemoveParamsSchema | footnotes |
| `layout.footnote.setContent` | `footnote.setContent` | FootnoteSetContentParamsSchema | footnotes |
| `layout.endnote.setContent` | `endnote.setContent` | EndnoteSetContentParamsSchema | footnotes |
| `layout.index.removeMarker` | `index.removeMarker` | IndexRemoveMarkerParamsSchema | index |
| `layout.toc.deleteStyle` | `toc.deleteStyle` | TocDeleteStyleParamsSchema | toc |
| `layout.xref.deleteFormat` | `xref.deleteFormat` | XrefDeleteFormatParamsSchema | crossReferences |

- **DESTRUCTIVE_OPS**: `"anchor.remove", "xref.remove", "footnote.remove", "endnote.remove", "index.removeMarker", "toc.deleteStyle", "xref.deleteFormat"` 추가(`frame.delete` 선례 — 콘텐츠 파괴 = D-8 인간 승인). `*.setContent`·`note.convert`는 편집계라 제외.
- **타입 내보내기**: 각 스키마에 `z.infer` 타입 + JSDoc 1행(기존 형식 `/** Parsed \`anchor.remove\` op. */`).
- `layout-op.response.ts` `inverseOps` 주석 갱신(§0.1).

### 4.2 검증

- `layout-op.schema.test.ts`: 각 신규 op의 parse 성공 + id 공백/누락 실패.
- `tool-catalog.test.ts`: 카운트 `53 → 62`(신규 9), 고유 이름 검증, `featureGate` 검증(스펙의 featureGate가 EditorFeatureFlag 유니언에 존재).

---

## 5. WU-3 — editor-commands 역연산 배선 (`packages/layout-editor`)

**파일:**
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.ts`
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`

### 5.1 Preflight(검증) 분기

신규 op 9개의 `PlannedOp` 유니언 추가:

```ts
| { kind: "anchorRemove"; op: AnchorRemoveOp }
| { kind: "xrefRemove"; op: XrefRemoveOp }
| { kind: "footnoteRemove"; op: FootnoteRemoveOp }
| { kind: "endnoteRemove"; op: EndnoteRemoveOp }
| { kind: "footnoteSetContent"; op: FootnoteSetContentOp }
| { kind: "endnoteSetContent"; op: EndnoteSetContentOp }
| { kind: "indexRemoveMarker"; op: IndexRemoveMarkerOp }
| { kind: "tocDeleteStyle"; op: TocDeleteStyleOp }
| { kind: "xrefDeleteFormat"; op: XrefDeleteFormatOp }
```

preflight 스위치(기존 `case "anchor.insert"` 위치)에 추가 — **대상 존재 검증**:

- `anchorRemove`: `(deps.element.data.textAnchors ?? []).some(a => a.id === op.anchorId)` 아니면 `fail(OP_INVALID, "Unknown text anchor")`.
- `xrefRemove`: `(doc.crossReferences ?? [])` 검증.
- `footnoteRemove`: `(doc.footnotes ?? [])` 검증. `endnoteRemove`: `(doc.endnotes ?? [])`.
- `footnoteSetContent`/`endnoteSetContent`: 대상 존재 + content 유효(문자열 — 항상 참).
- `indexRemoveMarker`: `(doc.indexMarkers ?? [])`.
- `tocDeleteStyle`: `(doc.tocStyles ?? [])`.
- `xrefDeleteFormat`: `(doc.crossReferenceFormats ?? [])`.

### 5.2 Execute 분기 (정확 코드)

기존 장문 브랜치의 warning 제거와 병행한다. **캡처 규칙**: execute에서 문서 직접 읽기는 `readElementDataSafe`/`readPageDataFlushed(deps.element)` 사용(기존 `xref.insert`의 `deps.element.data` 사용 패턴과 동일 — 배치 시작 직후 상태).

```ts
case "anchorRemove": {
  const ok = deps.manager.deleteTextAnchor(item.op.anchorId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown text anchor: ${item.op.anchorId}`); break; }
  break;
}
case "xrefRemove": {
  const ok = deps.manager.deleteCrossReference(item.op.xrefId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown cross-reference: ${item.op.xrefId}`); break; }
  break;
}
case "footnoteRemove": {
  const ok = deps.manager.deleteFootnote(item.op.footnoteId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown footnote: ${item.op.footnoteId}`); break; }
  break;
}
case "endnoteRemove": {
  const ok = deps.manager.deleteEndnote(item.op.endnoteId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown endnote: ${item.op.endnoteId}`); break; }
  break;
}
case "footnoteSetContent": {
  const ok = deps.manager.updateFootnoteContent(item.op.footnoteId, item.op.content);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown footnote: ${item.op.footnoteId}`); break; }
  break;
}
case "endnoteSetContent": {
  const ok = deps.manager.updateEndnoteContent(item.op.endnoteId, item.op.content);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown endnote: ${item.op.endnoteId}`); break; }
  break;
}
case "indexRemoveMarker": {
  const ok = deps.manager.deleteIndexMarker(item.op.markerId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown index marker: ${item.op.markerId}`); break; }
  break;
}
case "tocDeleteStyle": {
  const ok = deps.manager.deleteTocStyle(item.op.tocStyleId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown TOC style: ${item.op.tocStyleId}`); break; }
  break;
}
case "xrefDeleteFormat": {
  const ok = deps.manager.deleteCrossReferenceFormat(item.op.formatId);
  if (!ok) { abort(ErrorCode.OP_INVALID, `Unknown cross-reference format: ${item.op.formatId}`); break; }
  break;
}
```

`deleteCrossReference` 등의 반환값은 `boolean` — 현재 몇몇 기존 메서드가 `boolean`을 반환하므로 그대로 사용. `void` 반환인 경우(확인 후) 구현에서 boolean을 반환하도록 EditManager 서명을 통일한다(계획이 요구하는 규약: 삭제 계열은 모두 `boolean`).

### 5.3 원 op 측 역연산 기록 (기존 브랜치 수정)

`createdIds`에 id를 push한 **직후** 역연산을 `inverseOps.unshift(...)`로 기록한다. warning은 표현 가능해졌으므로 **삭제**:

| 기존 execute 브랜치 | 추가 코드 (manager 호출 직후) |
|---|---|
| `anchorInsert` | `inverseOps.unshift({ op: "anchor.remove", anchorId: created.id });` (`created.textAnchorId` 아니라 `anchor.id`) — `insertTextAnchor` 반환 `TextAnchorData` |
| `xrefInsert` | `inverseOps.unshift({ op: "xref.remove", xrefId: xref.id });` (createdIds에 push된 것과 동일 id) |
| `footnoteInsert` | `inverseOps.unshift({ op: "footnote.remove", footnoteId: insertedNote.id });` |
| `endnoteInsert` | `inverseOps.unshift({ op: "endnote.remove", endnoteId: insertedNote.id });` |
| `indexAddMarker` | `inverseOps.unshift({ op: "index.removeMarker", markerId: marker.id });` + **경고 1행 유지**: `"index.addMarker inverse removes only the marker; a topic supplied via levels remains"` (원자적 경로 `upsertIndexTopicAndInsertMarker` 사용 중 — 마커 id 반환 동일) |

주의: `createdIds`에 이미 push된 id와 역연산의 id는 동일해야 한다. `anchorInsert`의 현재 실행부가 `createdIds.push(anchor.id)`인지 확인(`insertTextAnchor` 반환값의 `id`).

### 5.4 setOptions/toc.setStyle/note.convert 역연산 (이전값 캡처)

execute에서 **적용 직전** 문서를 읽어 이전 패치를 구성한다:

```ts
const prevFootnotePatch = (patch: FootnoteSetOptionsOp): FootnoteSetOptionsOp => {
  const current = readPageDataFlushed(deps.element).footnoteOptions; // 존재하지 않으면 DEFAULT_FOOTNOTE_OPTIONS 기준
  const base = current ?? DEFAULT_FOOTNOTE_OPTIONS; // 'layout-element/react'에서 타입 임포트
  const pickPair = <K extends keyof FootnoteSetOptionsOp>(key: K):
    FootnoteSetOptionsOp[K] extends undefined ? never : { [P in K]: FootnoteSetOptionsOp[P] } | undefined =>
    (patch[key] !== undefined ? { [key]: (base as Record<string, unknown>)[key as string] } : undefined) as never;
  return { /* 개별 필드 병합 */ };
};
```

— 위 제네릭 대신 **명시적 필드 나열**로 구현한다(RULES type-safe 우선):

```ts
const makeFootnoteInverse = (patch: FootnoteSetOptionsOp, base: Partial<FootnoteOptions>): LayoutOp => ({
  op: "footnote.setOptions",
  ...(patch.numberingStyle !== undefined && { numberingStyle: base.numberingStyle ?? "arabic" }),
  ...(patch.startAt !== undefined && { startAt: base.startAt ?? 1 }),
  ...(patch.restartEvery !== undefined && { restartEvery: base.restartEvery ?? "none" }),
  ...(patch.prefix !== undefined && { prefix: base.prefix ?? "" }),
  ...(patch.suffix !== undefined && { suffix: base.suffix ?? "" }),
  ...(patch.showPrefixSuffixIn !== undefined && { showPrefixSuffixIn: base.showPrefixSuffixIn ?? "none" }),
  ...(patch.referencePosition !== undefined && { referencePosition: base.referencePosition ?? "superscript" }),
  ...(patch.separator !== undefined && { separator: base.separator ?? "\t" }),
  ...(patch.spanFootnotesAcrossColumns !== undefined && { spanFootnotesAcrossColumns: base.spanFootnotesAcrossColumns ?? true }),
  ...(patch.allowSplitFootnotes !== undefined && { allowSplitFootnotes: base.allowSplitFootnotes ?? true }),
} as LayoutOp);
```

- `prefix`/`suffix`의 "미설정" 표현은 `""` 관례(`EditManager.updateFootnoteOptions`의 `if (nextOpts.prefix === "") delete nextOpts.prefix;`)를 따른다.
- 참조 기본값은 **`DEFAULT_FOOTNOTE_OPTIONS`/`DEFAULT_ENDNOTE_OPTIONS`에서 읽는다**(매직 값 금지 — 위 표기는 설명용).
- `noteConvert`: `warnings.push`를 삭제하고 `inverseOps.unshift({ op: "note.convert", direction: item.op.direction === "footnotesToEndnotes" ? "endnotesToFootnotes" : "footnotesToEndnotes" })`.
- `tocSetStyle`: prev = `docs.tocStyles.find(s => s.id === op.id)` → 존재하면 `inverseOps.unshift({ op: "toc.setStyle", ...prev })`(prev 객체에 `deleteTocStyle`의 delete 경로는 필요 없음 — setStyle이 존재하지 않으면 생성이므로 prev 존재 시 setStyle-prev로 충분), **prev 부재 시** `inverseOps.unshift({ op: "toc.deleteStyle", tocStyleId: item.op.id })`.
- `footnoteSetContent`/`endnoteSetContent`/`xrefDeleteFormat`/`tocDeleteStyle`/`indexRemoveMarker`/각 remove 원 op의 역연산: 원 op가 새 op이므로 여기서는 배선 불필요(에이전트는 `createdIds` 없이 id를 알고 재제출 가능 — insert의 inverse로 충분).
- **유지되는 경고**(기존 그대로): `tocGenerate`, `tocUpdate`, `indexGenerate` — "inverse is not expressible as ops; client history owns rollback".

### 5.5 검증

- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`:
  1. **xref 삽입→역연산 배치**: `applyLayoutOps([{ op: "xref.insert", ... }])`의 `result.inverseOps[0]`가 `{ op: "xref.remove", xrefId: created.id }` — 이를 두 번째 `applyLayoutOps`에 재제출하면 본문 토큰·레지스트리 소멸 + `deletedIds` 비어도 문장 수 0이 아니라는 등 문서 단언은 `deps.element.data` 기준.
  2. **footnote 삽입×2 → remove 첫 번째**: 재매김 후 남은 참조 `content === "1"`.
  3. **anchor 삽입→remove**: crossReference가 앵커를 가리키면 unresolved 유지.
  4. **note.convert 왕복**: `footnotesToEndnotes` → 역연산 배치 → footnotes 복원(토큰 `footnoteId` 복귀).
  5. **setOptions 이전 패치**: `footnote.setOptions({ prefix: "[" })` 후 역연산 배치 → prefix 소멸(content에 접두사 없음).
  6. **toc.setStyle 신규 → toc.deleteStyle 역연산**.
  7. **DESTRUCTIVE_OPS 승인 흐름**: agent 모드에서 `xref.remove`가 D-8 승인 요구 — 기존 destructive 테스트 패턴 참조(`layout-session-policy.test.ts` 또는 destructive 관련 기존 케이스).
- 기존 테스트 수정: "inverse is not expressible" 경고를 단언한 케이스가 있다면 expressible로 갱신(경고 제거분).

---

## 6. 완료 체크리스트 (전 단계 통과 시에만 완료 선언)

1. [ ] `packages/dto`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(카운트 갱신 포함)
2. [ ] `packages/layout-element`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과, `long-doc-remove.test.ts` 신규 PASS — **dist 재빌드는 승인 후**
3. [ ] `packages/layout-editor`: `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 통과(editor-commands 신규 케이스 PASS)
4. [ ] `apps/pdf-gen`·`apps/cts/layout`: `pnpm tsc --noEmit` 0 에러(dist 재빌드 후)
5. [ ] byte-identity: 피처 미사용 문서에서 신규 op가 아무 키도 추가하지 않음 — 기존 `long-doc-byte-identity.test.ts` 통과 유지
6. [ ] `ApplyResult.inverseOps` 문서 주석 갱신 완료
7. [ ] 커밋: 사용자 명시 요청 시에만, Conventional Commits(`feat(long-doc): add agent compensating inverse ops`)

## 7. 금지 사항

- `toc.generate`/`toc.update`/`index.generate`를 억지로 op-역연산화 금지(다중 엔티티 — 클라이언트 히스토리 경고 유지).
- 역연산 배치 적용 시 새 스냅샷 push를 억제하거나 히스토리를 조작하는 금지(D-17 계약) — 보상 배치도 정상 커밋(1 스냅샷)이다. 라벨은 `AI: Undo (compensation)` 권장(`applyLayoutOps`의 `intent` 인자로 에이전트가 넘기므로, `applyOpsFromInverse` 헬퍼를 둘 필요 없음 — 클라이언트가 intent를 직접 넘긴다).
- EditManager에 `EditManagerEventType` 변화 없음(신규 이벤트 없음) — `_commitDocumentMutation` 재사용.
