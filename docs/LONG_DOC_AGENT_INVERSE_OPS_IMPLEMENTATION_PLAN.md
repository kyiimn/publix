# 장문 기능 에이전트 보상 역연산(op) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-08
> **대상 기능:** 장문(목차/색인/상호 참조/텍스트 앵커) op의 **op 표현 가능 역연산** — 에이전트가 `ApplyResult.inverseOps`를 그대로 배치 재제출하여 op 수준으로 되돌릴 수 있게 한다
> **대상 패키지:** `packages/layout-element`(EditManager), `packages/dto`(op 스키마·tool-catalog), `packages/layout-editor`(editor-commands·테스트)
> **기준 문서:** [`LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md`](./LONG_DOCUMENT_FEATURES_IMPLEMENTATION_PLAN.md) · [`packages/dto/src/agent/layout-op.response.ts`](../packages/dto/src/agent/layout-op.response.ts) · [`RULES.md`](../RULES.md)
> **상태:** 2026-12-08 검증 시 확인된 제3 한계(장문 명령 역연산 미표현)의 해소 계획

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

1. **D-17 계약 불변**: `ApplyResult.inverseOps` 복원의 **정식 경로는 여전히 클라이언트 히스토리 롤백**이다. 이 계획은 역연산이 "기록 전용"에서 **실행 가능**이 되게 할 뿐, 스냅샷 undo(`use-editor-history.ts`, `historyId` 소유권 판정)를 대체하지 않는다. `layout-op.response.ts`의 `inverseOps` 주석을 "audit/trace only" → "executable compensation batch (agent may re-submit); client history rollback remains authoritative (D-17)"로 갱신한다.
2. **근사 구현 금지**: "삭제는 prune에 맡긴다"는 식의 우회 금지. 각 remove op는 **본문 토큰 + 레지스트리를 같은 커밋(1 Undo 스냅샷)에서 함께 제거**한다. `EditManager._commitDocumentMutation` 순수 변이 패턴을 그대로 따른다.
3. **중복 구현 금지**: 토큰 제거는 기존 `_mapInlineItemsInDocument`(edit-manager.ts)를 재사용하고, 필요 시 `pruneOrphanedLongDocEntries` 순서를 유지한다. 새 순회를 작성 금지.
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
- **EditManager에 이미 존재**(`src/edit/edit-manager.ts`): `deleteCrossReference(xrefId)` · `deleteIndexMarker(markerId)` · `deleteIndexMarkersForTopic(topicId)` · `deleteTocStyle(id)` · `deleteCrossReferenceFormat(id)` · `upsertIndexTopicAndInsertMarker` · `_mapInlineItemsInDocument` · `_dropIndexMarkerTokensInDocument`.
- **EditManager에 없음**(이 계획에서 추가): `deleteTextAnchor`.
- `layout-op.schema.ts` 행 964: `DESTRUCTIVE_OPS = ["frame.delete", "press", "copy", "requestSave"]`. 제거 계열 신규 op는 여기에 추가해 인간 승인(D-8)을 유지한다.
- `tool-catalog.test.ts` 행 13: `expect(EDITOR_TOOL_SPECS).toHaveLength(53)` — 신규 op 추가 시 갱신.
- `layoutOpTargetIds`(layout-op.schema.ts) — 신규 remove op는 대상 프레임이 없으므로 `[]`.

---

## 2. 역연산 표현 가능성 매트릭스 (이 계획의 산출 범위)

| 원 op | 역연산 | 실행 주체 | 비고 |
|---|---|---|---|
| `anchor.insert` | **`anchor.remove`** (신규) | `EditManager.deleteTextAnchor` (신규) | 크로스 참조가 앵커를 가리키면 `deleteTextAnchor`는 **토큰만 제거하고 레지스트리 남김? NO — 레지스트리에서도 제거**하며, `pruneOrphanedLongDocEntries`와 동일하게 이를 가리키던 `crossReferences`는 유지(unresolved, InDesign 표준) |
| `xref.insert` | **`xref.remove`** (신규) | `EditManager.deleteCrossReference` (기존) | 본문 토큰(stories·페이지·표 셀·tableStories 제거 포함) + 레지스트리 |
| `index.addMarker` | **`index.removeMarker`** (신규) | `deleteIndexMarker` (기존) | 마커만 제거. `levels` 제공으로 생성된 토픽은 남는다(색인 토픽은 InDesign에서도 독립 엔티티) — 경고 1행 남김 |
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

### 3.4 검증

- [NEW] `packages/layout-element/src/edit/long-doc-remove.test.ts`:
  1. `insertCrossReference → deleteCrossReference(created.id)` 후 본문 토큰·레지스트리 소멸(1 커밋 — `documentMutation` 이벤트 1회 단언).
  2. `insertTextAnchor → deleteTextAnchor` 후 `textAnchors` 소멸, 이 앵커를 가리키던 `crossReferences`는 **유지**.
  - 테스트 호스트 구성은 기존 edit-layer 테스트의 문서 마운트 패턴(`src/edit/thread-empty-frame-focus.test.ts` 상단 참조)으로 `LayoutDocumentElement` 마운트 + `EditManager` 접근.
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

- `LayoutOpSchema` discriminatedUnion에 5개 추가. `layoutOpTargetIds`: 전부 `[]`.
- **Params 스키마**(`tool-catalog.ts`): `export const AnchorRemoveParamsSchema = AnchorRemoveOpSchema.omit({ op: true });` … 5개 동일 패턴.
- **EDITOR_TOOL_SPECS** 추가(이름/게이트):

| tool name | op | paramsSchema | featureGate |
|---|---|---|---|
| `layout.anchor.remove` | `anchor.remove` | AnchorRemoveParamsSchema | crossReferences |
| `layout.xref.remove` | `xref.remove` | XrefRemoveParamsSchema | crossReferences |
| `layout.index.removeMarker` | `index.removeMarker` | IndexRemoveMarkerParamsSchema | index |
| `layout.toc.deleteStyle` | `toc.deleteStyle` | TocDeleteStyleParamsSchema | toc |
| `layout.xref.deleteFormat` | `xref.deleteFormat` | XrefDeleteFormatParamsSchema | crossReferences |

- **DESTRUCTIVE_OPS**: `"anchor.remove", "xref.remove", "index.removeMarker", "toc.deleteStyle", "xref.deleteFormat"` 추가(`frame.delete` 선례 — 콘텐츠 파괴 = D-8 인간 승인).
- **타입 내보내기**: 각 스키마에 `z.infer` 타입 + JSDoc 1행(기존 형식 `/** Parsed \`anchor.remove\` op. */`).
- `layout-op.response.ts` `inverseOps` 주석 갱신(§0.1).

### 4.2 검증

- `layout-op.schema.test.ts`: 각 신규 op의 parse 성공 + id 공백/누락 실패.
- `tool-catalog.test.ts`: 카운트 `53 → 58`(신규 5), 고유 이름 검증, `featureGate` 검증(스펙의 featureGate가 EditorFeatureFlag 유니언에 존재).

---

## 5. WU-3 — editor-commands 역연산 배선 (`packages/layout-editor`)

**파일:**
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.ts`
- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`

### 5.1 Preflight(검증) 분기

신규 op 5개의 `PlannedOp` 유니언 추가:

```ts
| { kind: "anchorRemove"; op: AnchorRemoveOp }
| { kind: "xrefRemove"; op: XrefRemoveOp }
| { kind: "indexRemoveMarker"; op: IndexRemoveMarkerOp }
| { kind: "tocDeleteStyle"; op: TocDeleteStyleOp }
| { kind: "xrefDeleteFormat"; op: XrefDeleteFormatOp }
```

preflight 스위치(기존 `case "anchor.insert"` 위치)에 추가 — **대상 존재 검증**:

- `anchorRemove`: `(deps.element.data.textAnchors ?? []).some(a => a.id === op.anchorId)` 아니면 `fail(OP_INVALID, "Unknown text anchor")`.
- `xrefRemove`: `(doc.crossReferences ?? [])` 검증.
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
| `indexAddMarker` | `inverseOps.unshift({ op: "index.removeMarker", markerId: marker.id });` + **경고 1행 유지**: `"index.addMarker inverse removes only the marker; a topic supplied via levels remains"` (원자적 경로 `upsertIndexTopicAndInsertMarker` 사용 중 — 마커 id 반환 동일) |

주의: `createdIds`에 이미 push된 id와 역연산의 id는 동일해야 한다. `anchorInsert`의 현재 실행부가 `createdIds.push(anchor.id)`인지 확인(`insertTextAnchor` 반환값의 `id`).

### 5.4 toc.setStyle 역연산 (이전값 캡처)

execute에서 **적용 직전** 문서를 읽어 이전 정의를 구성한다:

- `tocSetStyle`: prev = `docs.tocStyles.find(s => s.id === op.id)` → 존재하면 `inverseOps.unshift({ op: "toc.setStyle", ...prev })`(prev 객체에 `deleteTocStyle`의 delete 경로는 필요 없음 — setStyle이 존재하지 않으면 생성이므로 prev 존재 시 setStyle-prev로 충분), **prev 부재 시** `inverseOps.unshift({ op: "toc.deleteStyle", tocStyleId: item.op.id })`.
- `xrefDeleteFormat`/`tocDeleteStyle`/`indexRemoveMarker`/각 remove 원 op의 역연산: 원 op가 새 op이므로 여기서는 배선 불필요(에이전트는 `createdIds` 없이 id를 알고 재제출 가능 — insert의 inverse로 충분).
- **유지되는 경고**(기존 그대로): `tocGenerate`, `tocUpdate`, `indexGenerate` — "inverse is not expressible as ops; client history owns rollback".

### 5.5 검증

- [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`:
  1. **xref 삽입→역연산 배치**: `applyLayoutOps([{ op: "xref.insert", ... }])`의 `result.inverseOps[0]`가 `{ op: "xref.remove", xrefId: created.id }` — 이를 두 번째 `applyLayoutOps`에 재제출하면 본문 토큰·레지스트리 소멸 + `deletedIds` 비어도 문장 수 0이 아니라는 등 문서 단언은 `deps.element.data` 기준.
  2. **anchor 삽입→remove**: crossReference가 앵커를 가리키면 unresolved 유지.
  3. **toc.setStyle 신규 → toc.deleteStyle 역연산**.
  4. **DESTRUCTIVE_OPS 승인 흐름**: agent 모드에서 `xref.remove`가 D-8 승인 요구 — 기존 destructive 테스트 패턴 참조(`layout-session-policy.test.ts` 또는 destructive 관련 기존 케이스).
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
