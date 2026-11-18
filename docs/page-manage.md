# 페이지 관리 기능 설계 — 추가/제거/순서변경/면번호 수정

> 대상: `LayoutEditor` 우측 사이드바 "문서 구조" 탭(`PagePane`).
> 상태: 설계 확정 — greenfield 에이전트가 이 문서만으로 구현 가능하도록 정밀화.
> 승인 요건: `packages/layout-element` 수정 포함 → 구현 전 사용자 승인 필수.

---

## 0. 목표

`PagePane`(우측 사이드바 페이지 스트립)에 다음을 추가한다:

1. **페이지 추가** — 사양 다이얼로그(면번호·규격·크기·여백·단·스타일)로 지정, 활성 면 뒤 삽입.
2. **페이지 제거** — 확인 다이얼로그(걸침 경고 포함), 마지막 1개는 제거 불가.
3. **드래그 순서변경** — 드롭 확정 시점에 걸침 경고.
4. **면 번호 수정** — 단일 다이얼로그, 중복 시 밀기 알고리즘.

모든 연산은 **undo/redo 가능**(기존 `pushSnapshot` 기반).

### 0.1 작업 전 필수 로드

- 루트 `RULES.md`(전체) + `packages/layout-element/AGENTS.md`(엔진 계약)를 구현 시작 전에 로드한다.
- 이 문서의 §11(금지 사항)·§10(검증)은 스킵 불가.

---

## 1. 데이터 모델 — `pageNumber` (auto vs explicit)

`PageData.pageNumber`는 **선택 필드**이며, 두 상태를 가진다.

| 구분            | `pageNumber` 필드      | 저장          | 유효 번호(렌더/정렬용)            |
| --------------- | ---------------------- | ------------- | --------------------------------- |
| **auto**        | 미지정(`undefined`)    | **저장 안 함** | 배열 순서 기반 순차 유도(§2.1)     |
| **explicit**    | 지정(양의 정수)        | 저장          | 그 값 그대로(공백/gap 허용)       |

**불변식 I-1**: `DocumentData.pages` 배열은 항상 **유효 번호 오름차순** 정렬 유지.
(모든 페이지 연산 핸들러가 배열을 재구성한 뒤 유효 번호 기준 stable 정렬을 1회 적용한다.)
**불변식 I-2**: auto 페이지는 `pageNumber` 필드를 갖지 않는다 — 어떤 연산도 auto 페이지에
번호를 쓰지 않는다. (밀기 §5의 "고정" 규칙은 명시적 예외다.)
**불변식 I-3**: 유효 번호의 단일 소스는 §2.1의 `resolvePageEffectiveNumbers`다.
엔진·pdf-gen·layout-ui 어디서든 **임시 폴백(`?? index + 1`, `?? MAX_SAFE_INTEGER` 등)으로
유효 번호를 유도하는 것을 금지**한다(§2.9 감사표 참조).

> 현재 엔진은 이 모델을 위반한다: `document.element.ts` 데이터 setter가 미지정 페이지에
> `i + 1`을 주입해 왕복 보존한다. §2가 이를 바로잡는다.
> **호환성**: 기존 저장 문서는 이미 전 페이지에 explicit 번호가 저장되어 있으므로(구
> auto-fill의 왕복 보존), 엔진 변경 후에도 byte-identical로 로드된다. 마이그레이션 불필요.

---

## 2. 엔진 변경 (`packages/layout-element`) — auto 미저장 실현

### 2.1 신규 순수 헬퍼 — 유효 번호 해석 (단일 소스)

파일: `packages/layout-element/src/engine/page-order.ts` (신규, DOM-free)

```ts
/**
 * 페이지 배열에서 각 페이지의 유효 면 번호(1-based)를 해석한다.
 *
 * 배열 순서를 따라 순회하며:
 * - explicit(`pageNumber` 지정): 그 값을 유효 번호로 삼고, 커서를 `값 + 1` 이상으로 이동.
 * - auto(`pageNumber` 미지정): 커서 값을 유효 번호로 삼고 커서를 1 증가.
 *
 * 배열 순서가 항상 유지되며, explicit 번호는 공백(gap)을 만들 수 있다.
 *
 * @param pages - `{ id, pageNumber }` 배열 (문서 배열 순서)
 * @returns 입력과 같은 순서·길이의 유효 번호 배열
 * @throws 없음 — 입력 배열이 비어 있으면 빈 배열
 *
 * @example
 * resolvePageEffectiveNumbers([
 *   { id: 'a', pageNumber: undefined },  // auto → 1
 *   { id: 'b', pageNumber: 5 },          // explicit → 5 (next=6)
 *   { id: 'c', pageNumber: undefined },  // auto → 6
 * ]); // → [1, 5, 6]
 */
export function resolvePageEffectiveNumbers(
  pages: ReadonlyArray<{ id: string; pageNumber?: number }>,
): number[] {
  let next = 1;
  return pages.map((page) => {
    if (page.pageNumber === undefined) return next++;
    const eff = Math.max(1, Math.floor(page.pageNumber));
    next = Math.max(next, eff + 1);
    return eff;
  });
}
```

- **내보내기(export)**: `src/engine/index.ts` + `src/index.ts`(바닐라 엔트리)에서
  re-export하여 layout-ui·pdf-gen이 `layout-element`에서 import 가능하게 한다.
  `src/react/index.ts`가 바닐라를 re-export하면 react 엔트리 추가는 불필요(기존 패턴 확인).
- **단일 소스**: 이 로직을 다른 파일에 복제·재구현하는 것을 금지한다. 모든 소비처는
  이 함수를 import한다(§2.7~2.9, §3).
- **테스트**: `packages/layout-element/src/engine/page-order.test.ts` 신규 — 기존
  `z-order-engine.test.ts`의 vitest 패턴(루트 `pnpm vitest run`이 실행). 필수 케이스:
  1. 전부 auto `[a,b,c]` → `[1,2,3]`
  2. 전부 explicit `[5,1,9]`(배열 순서) → 각 값 그대로, 커서 동작 확인
  3. 혼합 `[auto, exp=5, auto]` → `[1,5,6]`
  4. explicit 후 auto 연속 `[exp=5, auto, auto]` → `[5,6,7]`
  5. 빈 배열 → `[]`
  6. explicit 값에 소수/음수/0 입력 방어(`max(1, floor(v))`) — `0`→1, `-3`→1, `2.9`→2
  7. 커서 되돌림 없음 확인: `[auto(1), exp=1]`은 충돌 상태로 `[1,1]`을 그대로 반환
     (해석은 판정하지 않고, §5 밀기가 충돌을 해소한다)

### 2.2 `document.element.ts` 데이터 setter — auto-fill 제거 (≈L1433~1439)

현재:

```ts
const rawChild = pages[i]!;
const child = rawChild.pageNumber === undefined
  ? { ...rawChild, pageNumber: i + 1 }
  : rawChild;
```

→ `const child = pages[i]!;` 로 교체(auto-fill 완전 제거). 관련 주석("번호는 저장 가능한
데이터이므로… 왕복 보존")도 함께 갱신한다.

### 2.3 `document.element.ts` — 문서 순서 수집기 `_collectPageEntries()` 신규 (private)

`_layoutPageOrder`(≈L659~671)의 엔트리 수집 로직(childNodes 순회 + parked placeholder
매핑)을 **private 메서드로 추출**하여 `layout()`과 공유한다(중복 제거 + parked 순서 문제 해결).

```ts
/** 문서 배열 순서로 (마운트 + parked) 페이지 엔트리를 수집한다. */
private _collectPageEntries(): Array<{ id: string; pageNumber: number | undefined; element: LayoutPageElement; parked: boolean }> {
  // childNodes 순회: X-LAYOUT-PAGE → mounted, div[PARKED_PAGE_ATTR] → parked
  // parked는 this._parkedPages.get(parkedId)?.element로 매핑 (기존 _layoutPageOrder 로직 이식)
}
```

> **주의**: `this.items + this._parkedPages.values()` 결합은 **쓰지 않는다** —
> `_parkedPages` Map의 순서는 삽입 순서일 뿐 문서 순서가 아니다. 문서 순서의 단일
> 소스는 childNodes(데이터 setter reconcile이 `pages` 배열 순서로 appendChild했고,
> parked placeholder가 그 인덱스를 보존한다)다. `verify-page-reorder-parked.mjs`가
> 이 계약을 방어한다.

### 2.4 `document.element.ts` `layout()` — 엔진 편입 정렬 (≈L314~323)

현재: `this.items` + `_parkedPages.values()` 결합 후 `a.pageNumber ?? MAX_SAFE_INTEGER`
정렬 — 두 결함(Map 순서, 임시 폴백)을 모두 안고 있다.

→ 변경: §2.3의 `_collectPageEntries()`로 수집한 **문서 순서** 엔트리에
`resolvePageEffectiveNumbers`를 적용해 유효 번호를 구하고, 유효 번호 오름차순(+ 수집
인덱스 tie-break)으로 stable 정렬한다. 정렬 결과의 `.element.engine`만 `adoptPageEngines`에
전달한다(기존 filter 유지).

> 이 정렬은 I-1 위반 입력(외부 주입)에 대한 방어적 정규화다. I-1이 유지되는 동안에는
> no-op이어야 한다(정상 경로 무변경 — 기존 정합성 회귀가 이를 검증).

### 2.5 `document.element.ts` `_layoutPageOrder` — 유효 번호 정렬/슬롯 (≈L651~707)

1. 엔트리 수집을 §2.3의 `_collectPageEntries()`로 대체한다.
2. `resolvePageEffectiveNumbers(entries.map(e => ({ id: e.id, pageNumber: e.pageNumber })))`
   로 각 엔트리의 슬롯 번호를 정한다.
3. **기존 `numberedMax`/`nextVirtual` 블록(≈L699~706)과 defined-first/undefined-last
   정렬(≈L672~679)은 삭제**한다 — 새 해석이 그 역할을 대체한다(잔여 시 두 로직이 충돌).
4. 유효 번호 오름차순(+ 수집 인덱스 tie-break) stable 정렬 후, 기존 `lead`/`rowOfSlot`/
   `posOfSlot`/행 높이·"선행 빈 행 비소비" 로직(≈L709~737 이후)은 슬롯 번호만 소비하므로
   그대로 둔다.

### 2.6 `page.element.ts` 데이터 setter — 잔류 `_pageNumber` 함정 제거 (≈L1321)

현재:

```ts
if (data.pageNumber !== undefined) this._pageNumber = data.pageNumber;
```

→ `this._pageNumber = data.pageNumber;` (전체 교체 의미론).

**이유(반드시 반영할 것)**: 현재 코드는 explicit→auto 전환(드래그 §4.3에서 `pageNumber`를
삭제해 재주입) 시 **이전 explicit 번호가 `_pageNumber`에 잔류**해 extractData가 여전히
예전 번호를 내보낸다 — auto 전환이 무효가 되는 결정적 함정. 엔진 규약상 `data` setter는
전체 교체다(AGENTS.md). 변경 후 `extractData`/`_rawData`가 `undefined`를 그대로 반환하는지
확인한다(L1351·L1556·L416은 이미 `this._pageNumber`를 그대로 읽으므로 무변경).

### 2.7 `cross-page-geometry.ts` `buildRowTable` — 해석 일원화 (≈L112~158)

걸침 기하·인쇄의 행 테이블을 만드는 이 함수는 **자체 pageNumber 해석**(defined-first 정렬
L123~132 + `nextVirtual` L134~149)을 갖고 있다. §2.5와 어긋나면 DOM 배치(`_layoutPageOrder`)와
걸침 기하/인쇄 스니펫이 서로 다른 순서를 보는 사태가 벌어진다.

→ 변경: 자체 정렬/`numberedMax`/`nextVirtual` 블록을 삭제하고,
`resolvePageEffectiveNumbers(pages)` 결과를 페이지별 슬롯 번호로 사용한다(입력
`pages`는 이미 문서 배열 순서 — `buildRowTable` 호출부들이 배열 순서를 전달하는지
grep으로 확인: `DocumentEngine.refreshForeignOverlayPreview` 등). 이후 `row/pos/pitch`
계산은 기존 로직 유지.

### 2.8 `document.element.ts` `_resolveCrossPageOwners` — undefined skip 버그 (≈L361~396)

현재 `pe.data.pageNumber !== undefined`인 페이지만 `numberById`/`idByNumber`/관여 면
집계에 참여한다 → auto 페이지가 되는 순간 **걸침 소유 면 pinning이 무조건 실패**해
가상화(park) 중 걸침 스팬이 통째로 사라진다.

→ 변경: `engine.pageEngines` 순서(= §2.4의 채택 순서 = 문서 순서)로
`resolvePageEffectiveNumbers`를 적용해 유효 번호를 구하고, raw `data.pageNumber` 대신
유효 번호로 `numberById`/`idByNumber`/관여 면 집계를 수행한다. `crossPageInbound`의
`ownerPageNumber`는 §2.7 수정 후 행 테이블(= 유효 번호) 기반이므로 일치한다.

### 2.9 `z-order.ts`·`document-engine.ts` — 임시 폴백 제거

- `z-order.ts` ≈L117·L549·L708·L1104·L1140: `page.pageNumber ?? pageIndex + 1`류 폴백.
  → 호출부에서 `resolvePageEffectiveNumbers`로 구한 유효 번호를 전달받도록 변경한다.
  이 번호들은 `normalizeSpanZ`·z 문서가 행 테이블 엔트리(`pageNumber` 키)와 매칭하는
  값이므로, 어긋나면 걸침 z 정합이 조용히 실패한다. L117의 id-less 폴백 라벨(`page-…`)
  은 표시용이므로 유효 번호 기반으로 바꾼다.
- `document-engine.ts` ≈L377: `entryByPageIndex.get(pageIndex)?.pageNumber ??
  pageEngine.data.pageNumber` — 행 테이블(유효 번호) 우선 조회이므로 `??` 폴백을 제거하고
  행 테이블 결과를 단일 소스로 삼는다(행 테이블은 §2.7 이후 항상 번호를 갖는다).

### 2.10 `document.element.ts` `appendChildData` — auto-fill 정리 (≈L1252~1261)

현재 `pageNumber === undefined`면 `maxPageNumber + 1`을 주입한다.

→ 본 기능의 핸들러는 `element.data = {...}` 전체 교체 경로만 사용하므로 이 메서드는
임계 경로가 아니다. 다만 I-2를 지키려면: **구현 전에 이 메서드의 호출처를 grep으로
전수 확인**한다. auto-fill에 의존하는 호출처가 있으면 그 호출처가 명시 `pageNumber`를
전달하도록 수정하고, 이 메서드의 auto-fill 블록은 제거한다. 호출처가 없으면 블록만
제거한다.

### 2.11 빌드 의존성 — dist 재빌드 (워크플로 필수)

`layout-element`의 `package.json` exports는 **`dist/` 빌드산출물**을 가리키며, layout-ui와
pdf-gen은 workspace symlink로 그 dist를 import한다(dist는 gitignore). 따라서:

- 엔진 소스 변경 후 **반드시 `packages/layout-element`에서 `pnpm build`를 실행**해야
  layout-ui/pdf-gen(및 그 테스트)이 §2.1의 신규 export를 볼 수 있다.
- 이 빌드는 루트 AGENTS.md의 "빌드 승인" 대상이다 — 구현 승인 시 함께 승인받는다.
- dist 재빌드 없이 layout-ui 테스트를 돌려 `export not found`가 뜨면 **절대 layout-ui에
  같은 로직을 복제해 우회하지 않는다** — 빌드 단계를 빠뜨린 것이다(§11 참조).

---

## 3. pageNumber 사용처 전수 감사 (구현 중 1회 수행)

엔진 변경 직후 아래 grep으로 전수 조사하고, 각 히트를 (a) 해석기 소비/전달(OK),
(b) 임시 폴백(→ 해석기로 교체), (c) 순수 패스스루·저장(OK), (d) 테스트 픽스처(OK)로
분류해 기록한다:

```bash
grep -rn "pageNumber" packages/layout-element/src apps/pdf-gen/src apps/layout-ui/src \
  --include='*.ts' --include='*.tsx' | grep -v '.test.'
```

**사전 분류된 필수 처리처** (이미 확인된 임시 폴백/결함):

| 위치 | 현재 | 처치 |
| --- | --- | --- |
| `apps/layout-ui/src/components/editor/page-focus.ts:222` `toPageListItems` | `?? index + 1` | `resolvePageEffectiveNumbers` 적용 후 값 사용 — 스트립 슬롯·마운트 그룹·포커스 번호가 모두 이 값으로 파생되는 **layout-ui 단일 수렴점** |
| `apps/layout-ui/src/lib/layout-summary.ts:87` | `?? index + 1` | 동일 교체(에이전트 요약의 면 번호) |
| `apps/layout-ui/src/components/editor/pane/frame-tree-model.ts:653` | `?? -1` | 사용처 확인 후 유효 번호로 교체 |
| `apps/layout-ui/src/lib/layout-session-client.ts:802` | 숫자 id → `page.pageNumber === Number(id)` 조회 | 유효 번호 기준 조회로 교체(auto 페이지도 숫자 id로 조회 가능하게) |
| `apps/layout-ui/src/components/editor/layout-editor.tsx:1819` | `pageDoc.pageNumber ?? null` | 표시용 — 유효 번호 사용(선택) |
| `apps/layout-ui/src/lib/editor-commands.ts:1579·1595` | `page.setProps` op의 `pageNumber` + inverse `prior.pageNumber` 복원 | **auto 복원 불가 결함**: prior가 auto(=undefined)일 때 inverse가 auto를 표현 못 함 → prior undefined 시 inverse에서 `pageNumber` 키를 생략(전체 교체 의미론 §2.6과 정합 — undefined 주입이 auto로 되돌린다)하고, 기존 `text.setProps`의 "cannot express unset" 경고 패턴 제거가 가능한지 확인. DTO 변경 금지 |
| `apps/layout-ui/src/lib/place-gun-resolver.ts:114` | `record.page !== expected.pageNumber` | `expected`의 출처가 `toPageListItems` 계열이면 §3 첫 줄 교체로 자동 해소 — 출처 확인만 |
| desk/article/ad/image 라우트·사이드바 패널의 `pageNumber` 필터 | 서버 면번호(별개 도메인) | 불변경 |

---

## 4. 기능 구현 (`apps/layout-ui`)

모든 핸들러는 기존 `handleSpreadPagesChange`(layout-editor.tsx ≈L1718) 템플릿을 따른다:

```ts
const current = readElementDataSafe(element);        // flush-then-read
const next = /* pages 변경된 새 DocumentData */;
applyProgressiveRendering(element, next);
element.data = next;                                 // id 기반 reconcile + layout() (T6 충족)
const applied = readElementDataSafe(element);
lastSyncedElementDataRef.current = applied;
setDocumentData(applied);
pushSnapshot(applied);
onDirtyChange?.();
```

**공통 강제 사항**:

- **불변성**: `current`/`current.pages`를 절대 mutate하지 않는다. 항상 새 배열/객체를
  구성한다(`[...pages]`, `map`, `filter`, `splice`는 복사본에). (전개은 얕은 복사라
  `current.pages` 참조가 공유된다 — 원소 교체 시에도 새 배열을 만든다.)
- **id는 호스트가 발급**: 신규 페이지의 `id`는 `genUUID()`(`layout-element/react`에서
  import — `layout-editor-utils.ts`가 이미 import하는 동일 심볼)로 **호스트가 직접
  발급**해 `PageData.id`에 넣는다. 엔진 기능 발급에 맡기면 주입 전에 새 페이지 id를 알
  수 없어 포커스/스크롤이 불가능해진다.
- 모든 페이지 배열 조작은 **데이터**(전체 `pages`, parked 포함)를 대상으로 한다 —
  DOM/마운트 상태를 참조하지 않는다(가상화와 무관하게 동작).
- 조작 후 **불변식 I-1** 적용: `resolvePageEffectiveNumbers`(layout-element export)로
  유효 번호를 계산해 stable 정렬한다(정렬은 id-기반 stable, tie-break 배열 인덱스).

### 4.1 페이지 추가 — 사양 다이얼로그

"+" 버튼을 누르면 **사양 다이얼로그**(§4.1.1)를 연다. 확인 시 `handleAddPage(spec)` 실행.

**면번호 지정 여부에 따라 삽입 위치가 갈린다**:

- **면번호 지정(explicit)**: 새 페이지 `PageData.pageNumber`에 그 값을 넣는다. 배열
  삽입 위치는 임시(끝)로 두고, I-1 재정렬이 **그 면번호 위치로 이동**시킨다.
- **면번호 미지정(auto)**: `pageNumber` 키를 아예 두지 않는다(§1·§2.6). `activePageId`
  페이지의 **배열 바로 뒤 인덱스**에 끼워넣는다(활성 면이 없거나 무효하면 끝). 사양은
  "처음 규격"(§4.1.1 기본값)을 따른다.

공통 절차:

1. `PageAddSpec`(§4.1.1) + `children: []` + `id: genUUID()`(+ 선택적 `pageNumber`)로
   새 `PageData` 구성.
2. `pages` 배열에 끼워넣기(위 규칙) → I-1 재정렬 → 템플릿 적용.
3. `focusPage(newId)` + `revealPage(newId)`.

#### 4.1.1 페이지 추가 사양 다이얼로그 (`page-add-dialog.tsx`)

참고 구조: `apps/layout-ui/src/components/page-struct/page-struct-dialog.tsx`
(지면구조 추가/수정 다이얼로그). 폼·미리보기·검증 패턴을 그대로 따른다.

| 필드 | UI | 비고 |
| --- | --- | --- |
| **면번호** | `Input type=number` | 비우면 auto, 입력하면 explicit(양의 정수 검증) |
| **용지 규격 + 지면크기** | `Select`(프리셋) + `UnitInput`(폭/높이, mm) | 프리셋 선택 시 폭/높이 자동 기입, "사용자 정의"는 직접 입력 |
| **여백** | `UnitInput` × 4(상/하/좌/우, mm) | 0 이상 |
| **단** | `ColumnSettingPanel` | 단 수·간격·단 너비 (`computeEqualColumnWidths`/`padColumnWidths`/`computeEditableWidth` 재사용) |
| **스타일** | `TextStylePanel` | 글꼴/크기/색/장평/장식 + 문단 정렬·행간·들여쓰기·걸침표·워드랩 |

- **기본값 = 현재 문서(`DocumentData`)의 `width/height/padding 4면/columns/gap/
  paragraphStyle/textStyle`**: 다이얼로그 오픈 시 이 값으로 초기화한다. 사용자가
  변경하지 않으면 그 규격 그대로 적용된다. 규격 프리셋 표시는 `findPresetName(폭,높이)`로.
- 우측에 `LayoutEditor role="viewer"` 미리보기 + 편집 가능 폭/단 너비/총 사용 폭 요약
  (`PageStructDialog`와 동일한 요약 행, 초과 시 `disabled`).
- 폰트/색 옵션 로드: `fetchApi('/code/font-info?isUse=true')`·`/code/color-info?isUse=true`
  (`PageSettingDialog` ≈L142~170 패턴 복사 금지 — 동일 로직이면 커스텀 훅 추출 검토;
  최소한 동일 구조로 재사용).
- 확인 시 `PageAddSpec`을 부모로 반환:

```ts
type PageAddSpec = {
  pageNumber?: number;                 // undefined = auto
  width: number; height: number;
  paddingTop: number; paddingRight: number; paddingBottom: number; paddingLeft: number;
  columns: number[]; gap: number;
  paragraphStyle: ParagraphStyle; textStyle: TextStyle;
};
```

- **공유 상수 추출**: `PAPER_SIZE_PRESETS`·`findPresetName`은 현재
  `page-struct-dialog.tsx`(≈L65~101)에 국한된다. `@/components/editor/paper-size.ts`
  신규 파일로 추출하고, `page-struct-dialog.tsx`는 import하도록 전환한다(복제 금지).

### 4.2 페이지 제거 — 확인 다이얼로그

핸들러 `handleRemovePages(pageIds: string[])`:

1. **가드**: `pageIds`가 비어 있으면 no-op. `pageIds.length >= pages.length`이면
   (문서가 빌 위험) 전체를 거부하고 제거 버튼을 disable한다(버튼 disabled 조건:
   선택 0 또는 선택 수 = 전체 페이지 수).
2. 걸침 경고(§6): `pageIds`와 §6의 관여 집합의 교집합이 있으면 확인 다이얼로그에 경고
   문구를 포함한다. 없으면 일반 확인 문구.
3. 확인 후: `pages.filter(p => !set.has(p.id))` → I-1 재정렬(auto 재유도, explicit 번호
   유지·공백 허용) → 템플릿 적용.
4. 포커스/선택 정리는 `use-page-focus`의 기존 유효성 effect가 자동 처리한다.
5. **스레드 무결성 검증(구현 중 1회)**: 제거한 페이지에 속한 textFrame이 `stories`의
   `textFrameIds`에 잔류하는지 확인 — 잔류하면 그 사실과 재현 절차를 보고하고
   **묵시적 우회 금지**(엔진 스레드 정리 담당자—오너에게 에스컬레이션).

### 4.3 드래그 순서변경 — 드롭 확정 시 걸침 경고

**범위(v1)**: 단일 페이지 드래그만 지원한다(다중 선택 블록 이동은 out-of-scope —
구현하지 않는다). 드래그 시작은 셀 pointerdown(좌클릭)에서 이동 임계값(≥3px,
`frame-tree-pane.tsx` 패턴) 이후로 판정한다 — 임계값 미달은 클릭/더블클릭으로
간다(기존 클릭 선택·더블클릭 이동 동작 보존).

1. **드래그 중**: 로컬 상태로 순서 프리뷰만 유지(데이터·`element.data` 미변경·스냅샷
   없음). 셀 자리 교체 표시(삽입 인디케이터)로 목표 위치를 표시한다.
2. **드롭 인덱스 계산**: 포인터가 겹치는 셀(또는 ghost)의 배열 인덱스를 목표로,
   셀 폭의 앞/뒤 절반으로 before/after를 판정한다. 마지막 행 아래면 끝.
3. **드롭 확정 시**: 드래그된 페이지가 §6 관여 집합(소유 or 걸침 대상)에 있으면 경고
   다이얼로그 → 취소 시 프리뷰 폐기, 진행 시 4로.
4. 진행: 드래그된 페이지가 explicit이면 **auto로 전환**(`pageNumber` 키 삭제 —
   §2.6이 이를 유효하게 만든다). 배열에서 제거 후 목표 인덱스에 삽입 → I-1 재정렬 →
   템플릿 적용. 다른 explicit 페이지의 번호는 건드리지 않는다.

### 4.4 면 번호 수정 — 단일 다이얼로그 + 중복 밀기

신규 `page-number-dialog.tsx`:

- 전 페이지를 **유효 번호 오름차순**으로 나열(미니 셀 + 번호 표기), 각 행에 번호
  `Input type=number`(빈 값 = auto). 유효 번호를 기본값으로 표시한다.
- 확인 시 `handlePageNumbersChange(assignments: Array<{ id: string; pageNumber?: number }>)`:

1. **위치 배정 규칙(추가 §4.1과 동일)**: 번호가 부여/변경된 페이지는 "그 번호 위치로
   간다" — 기존 배열에서 제거 후, (유효 번호 < 새 번호)인 마지막 페이지 뒤에 삽입한다
   (새 번호가 최소면 맨 앞). 여러 페이지를 동시에 수정한 경우 새 번호 오름차순으로
   순서대로 배정한다.
2. I-1 재정렬로 유효 번호를 재계산한다.
3. **중복 검출**: 재계산된 유효 번호에서 같은 번호를 공유하는 페이지 쌍이 있으면(배정
   규칙상 explicit-explicit 충돌만 남는다) 확인 다이얼로그를 띄운다 — "N번이 이미
   사용 중입니다. 뒤로 밀겠습니까?" + 밀릴 페이지 목록 미리보기.
4. 확정 시 **밀기**(§5) → I-1 재정렬 → 템플릿 적용.

---

## 5. 밀기(중복 해소) 알고리즘 — 정밀 명세

단일 소스: `apps/layout-ui/src/components/editor/page-focus.ts`에 **순수 함수**로 구현
(테스트 필수, §10).

```text
pushDuplicateNumbers(
  pages: Array<{ id, pageNumber?: number }>,   // 배정 규칙(§4.4-1) 적용 후 배열 순서
  editedIds: ReadonlySet<string>,             // 이번에 사용자가 편집한 페이지
): { pages: 새 배정; pushed: Array<{ id, from, to }> }

1. eff = resolvePageEffectiveNumbers(pages)   // §2.1 import — 재구현 금지
2. 반복(고정점 루프 — 수렴 보장: 매 패스에 eff 총합이 엄격히 증가):
   a. eff에서 같은 번호를 공유한 그룹을 찾는다(없으면 종료).
   b. 각 그룹에서 "유지 페이지"를 정한다: 그룹 내 editedIds에 포함된 페이지
      (여러 개면 배열 순서상 먼저인 편집 페이지), 편집 페이지가 없으면 배열 순서상
      먼저인 페이지.
   c. 유지 페이지 외 나머지(밀림 페이지)의 번호를 유지 페이지 번호보다 큰 방향으로
      +1 씩 이동한다 — 이동 대상은 explicit 지정(고정, I-2의 명시적 예외):
      원래 explicit이면 pageNumber+1, auto이면 (유효 번호+1)을 explicit으로 기록.
   d. 밀린 페이지가 새 번호에서 다른 페이지와 겹치면 다음 패스에서 함께 밀린다.
3. "빈 영역 정지": +1 대상 번호가 다른 어떤 페이지의 유효 번호/explicit 번호도
   점유하지 않으면 그 자리에 멈춘다(연속 체인 N, N+1, N+2…이 비어 있는 첫 칸에서 정지).
4. 결과 pages(배정)와 pushed(밀림 내역, 확인 다이얼로그 미리보기에 표시)를 반환.
```

**필수 테스트 행렬**(`page-focus.test.ts` 확장 또는 `page-push.test.ts`):

1. 공백 없음: `[1,2,3,4]` 전부 explicit — 1번 페이지를 2로 편집 → 유지=편집 페이지(2),
   밀기 `2→3→4→(5 비어 정지)` → `[2,3,4,5]`, pushed 3건.
2. 공백: `[1,3,4]`(2 공백) — 1번을 3으로 편집 → `3→4→(5 비어 정지)` → `[3,4,5]`,
   2는 공백 유지.
3. auto 혼합: `[auto, exp=2]`(eff `[1,2]`) — auto 페이지를 2로 편집(explicit 지정) →
   배정 규칙으로 위치 이동 후 exp 페이지가 밀림 → 밀린 페이지는 explicit 고정.
4. 편집 아닌 쪽이 유지: 기존 explicit을 유지하고 새로 편집한 페이지가 밀리는 경우의
   반대 케이스 — 유지 규칙(editedIds 우선)을 검증.
5. 단일 페이지 문서, 2·3페이지 문서에서 편집 미발생(중복 없음 → pushed 빈 배열).
6. 여러 페이지 동시 편집이 서로 다른 번호로 가는 경우(배정 순서 = 번호 오름차순).
7. 고정점 수렴: 3페이지 전부 같은 번호로 편집한 극단 케이스(유지 1 + 나머지 순차 밀기).

---

## 6. 걸침(다중 면 걸침) 프레임 처리

- **판별 단일 소스**: `apps/layout-ui/src/components/editor/page-focus.ts`에 순수 헬퍼:

```ts
/**
 * 걸침 연산(제거·순서변경)의 경고 대상이 되는 페이지 id 집합을 반환한다.
 *
 * 소유 면(owner): 직속 프레임에 crossPage descriptor가 있는 페이지.
 * 걸침 대상 면(target): 같은 스프레드 행에서 소유 면 우측 destCount 슬롯 범위의 페이지.
 * 행/슬롯 공식은 엔진과 동일하다: lead = pageStart==='right' ? spread-1 : 0,
 * row = floor((lead + eff - 1) / spread).
 *
 * @param pages - 문서 배열 순서 페이지(면번호는 auto/explicit 혼합)
 * @param spreadPages - 펼침면 구성 페이지 수
 * @param pageStart - 첫 페이지 시작 방향
 * @returns 경고 대상 페이지 id 집합 (엔진 소거 규칙과 무관한 UX 사전 경고용 —
 *          과잉 경고는 허용, 누락은 불허)
 * @throws 없음
 */
export function collectCrossPageInvolvedPageIds(
  pages: ReadonlyArray<{ id: string; pageNumber?: number; children?: FrameData[] }>,
  spreadPages: number,
  pageStart: 'left' | 'right',
): Set<string>
```

  (유효 번호는 `resolvePageEffectiveNumbers`로 계산 — 재구현 금지. owner의
  `frame.crossPage.destCount`는 `CrossPageDescriptor` 타입에서 읽는다.)
- **경고 적용**: 제거(§4.2-2)와 드롭 확정(§4.3-3) 모두 이 집합을 사용한다.
  — owner-only 판별은 금지: 대상 면 제거/이동도 스팬을 깨뜨린다.
- **T6 트리거**: `element.data = {...}` 재주입이 `layout()`을 돌려 걸침 재해석·소거
  (D1 등)를 자동 수행한다. 별도 엔진 호출 금지.
- 경고 문구 예: "선택한 면은 다중 면 걸침 프레임을 포함하거나 걸침 대상입니다.
  이동/삭제하면 걸침 구성이 해제될 수 있습니다. 계속하시겠습니까?"

---

## 7. undo/redo

- 기존 `use-editor-history.pushSnapshot` + `pageDataEqual`(페이지 수·자식 id 순서·JSON
  비교)가 이미 페이지 구조 변경을 포착한다 — 각 핸들러에서 `pushSnapshot(applied)`만
  호출하면 된다. **`pageDataEqual`은 수정 금지**.
- `undo()`/`redo()`는 스냅샷 `pageData`를 재주입 — auto/explicit 상태(`pageNumber`
  키의 유무)까지 그대로 복원된다.
- "1 연산 = 1 스냅샷" 원칙: 드래그 프리뷰는 스냅샷 없음, 드롭 확정 시 1회.

---

## 8. 파일/컴포넌트 배치

| 파일 | 변경 |
| --- | --- |
| `packages/layout-element/src/engine/page-order.ts` | 신규: `resolvePageEffectiveNumbers` + `page-order.test.ts` |
| `packages/layout-element/src/engine/index.ts`·`src/index.ts` | resolver re-export |
| `packages/layout-element/src/components/layout/document.element.ts` | §2.2·§2.3(수집기)·§2.4·§2.5·§2.8·§2.10 |
| `packages/layout-element/src/components/layout/page.element.ts` | §2.6 (≈L1321 전체 교체) |
| `packages/layout-element/src/engine/cross-page-geometry.ts` | §2.7 (`buildRowTable` 해석 일원화) |
| `packages/layout-element/src/engine/z-order.ts`·`document-engine.ts` | §2.9 |
| `apps/pdf-gen/src/document-pdf/extract-post-data.ts` | §3 표 — `?? index+1` → resolver |
| `apps/layout-ui/src/components/editor/paper-size.ts` | 신규: `PAPER_SIZE_PRESETS`·`findPresetName` 추출 (`page-struct-dialog.tsx` import 전환) |
| `apps/layout-ui/src/components/editor/page-focus.ts` | `toPageListItems` 유효번호화(§3), `collectCrossPageInvolvedPageIds`(§6), 밀기 순수 함수(§5) |
| `apps/layout-ui/src/components/editor/pane/page-pane.tsx` | 추가/제거/면번호편집 버튼·드래그·`PagePaneProps` 확장 |
| `apps/layout-ui/src/components/editor/pane/editor-sidebar.tsx` | props 전달 |
| `apps/layout-ui/src/components/editor/layout-editor.tsx` | 핸들러 4종 + 다이얼로그 상태 |
| `apps/layout-ui/src/components/editor/popover/page-add-dialog.tsx` | 신규: §4.1.1 |
| `apps/layout-ui/src/components/editor/popover/page-number-dialog.tsx` | 신규: §4.4 |
| `apps/layout-ui/src/components/editor/popover/page-remove-confirm.tsx` | 신규(기존 AlertDialog 재사용 가능) |
| `apps/layout-ui/src/lib/layout-summary.ts`·`layout-session-client.ts`·`components/editor/pane/frame-tree-model.ts` | §3 표 처치 |

`PagePaneProps` 확장(제안):

```ts
onAddPage?: () => void;                       // 사양 다이얼로그 열기
onRemovePages?: (pageIds: string[]) => void;
onReorderPages?: (orderedPageIds: string[]) => void;
onEditPageNumbers?: () => void;               // 면번호 편집 다이얼로그 열기
```

---

## 9. 코딩 규칙 준수 (이 문서의 지시와 동등한 강제)

1. **RULES.md 로드**: 작업 전 `RULES.md#code-standards`, DTO·UI 관련 시 해당 anchor.
2. **JSDoc 필수**: 신규/수정 함수·클래스·인터페이스에 `@param`·`@returns`·`@throws`를
   예외 없이 포함. 분기·알고리즘이 복잡하면(§2.1·§5·§6) `@example` 태그에 실제
   입력/출력 예시를 반드시 포함한다.
3. **타입 안전**: `as any`·`@ts-ignore`·`@ts-expect-error` 금지(레포 강제 규칙).
4. **불변성**: 문서 데이터 조작은 언제나 새 배열/객체(§4 공통 강제 사항).
5. **중복 방지**: 새 유틸리티를 작성하기 전에 기존 구현을 탐색 도구로 확인(레포 규칙).
   이 문서가 지정한 단일 소스(resolver·paper-size·involved-set·밀기·수집기)는 반드시
   1곳에서만 구현하고 나머지는 import한다.
6. **모듈 크기**: 신규 파일 250 순수 LOC 상한(레포 규칙) — 다이얼로그가 크면 패널
   컴포넌트로 분리(`ColumnSettingPanel`/`TextStylePanel` 재사용이 이미 이를 지원).
7. **로거**: `console.log` 금지 — `createLogger`(레포 패턴) 사용.

---

## 10. 검증 (전부 통과해야 완료)

1. **타입체크**: `packages/layout-element`·`apps/layout-ui`·(pdf-gen 수정 시) 각 디렉터리에서
   `pnpm tsc --noEmit`.
2. **엔진 빌드**: `packages/layout-ui` 테스트 전 `packages/layout-element`에서 `pnpm build`
   (§2.11 — 승인 필수).
3. **단위 테스트**(루트 `pnpm vitest run` — layout-element 엔진 테스트 포함,
   layout-ui 커버리지 80% 게이트):
   - `page-order.test.ts`(§2.1 케이스 1~7).
   - layout-ui: 밀기 행렬(§5 케이스 1~7), `collectCrossPageInvolvedPageIds`
     (owner-only/owner+target/행 경계 spread 전환), `toPageListItems` 유효번호화
     (auto/explicit 혼합), 기존 `use-page-focus.test.ts`·`layout-editor-utils.test.ts`·
     `frame-tree-*` 회귀 전부 green.
4. **엔진 정합성 스크립트**(`packages/layout-element`에서 `npx tsx scripts/<name>`):
   - `verify-page-reorder-parked.mjs` — parked 중 pages 재배치 회귀(§2.3·§2.5)
   - `verify-parked-layout.mjs` — park × data 재주입(§2.2·§2.4)
   - `verify-document-edit.mjs` — 다중 페이지 편집 라운드트립
   - `verify-progressive-layout.mjs` — 시분할 표시 패스
   - `verify-cross-page-overlap.mjs`·`verify-cross-page-threading.mjs` — §2.7 해석 일원화
   - `verify-threading-virtualization.mjs` — §2.8 pin 회귀
   - `verify-thread-link.mjs` — 스레드 편집 API 정합(§4.2-5 검증 보조)
5. **실패 시 규칙**: 정합성 스크립트·테스트 실패는 **우회 금지 — 원인 보고 후
   중단**. 특히 엔진 계약(byte-identity·park·걸침) 위반은 사용자에게 에스컬레이션.

---

## 11. 구현 금지 사항 (DO NOT)

1. **resolver 재구현 금지** — `resolvePageEffectiveNumbers`를 엔진 밖(layout-ui·pdf-gen)에
   복제하지 않는다. 반드시 import한다(§2.11 빌드 선행).
2. **임시 폴백 재도입 금지** — `pageNumber ?? index + 1`·`?? -1`·
   `?? MAX_SAFE_INTEGER` 폴백을 어떤 소비처에도 남기지 않는다(§3 감사표 완료 판정).
3. **auto-fill 재도입 금지** — 데이터 setter(`document.element.ts` ≈L1437)·
   `appendChildData`(≈L1253)에 번호 자동 주입을 되살리지 않는다.
4. **잔류 로직 금지** — `_layoutPageOrder`·`buildRowTable`의 기존
   `numberedMax`/`nextVirtual`/defined-first 정렬을 삭제하지 않고 남겨두지 않는다(§2.5·§2.7).
5. **DOM 직접 조작 금지** — 페이지 추가/제거/재배치를 `appendChild`/`remove`·DOM
   순서 조작으로 수행하지 않는다. 반드시 `element.data = {...}` 전체 교체 경로.
6. **mutate 금지** — `current.pages` 원소/배열을 직접 수정하지 않는다(§4 공통).
7. **pageDataEqual·use-editor-history 수정 금지** — undo/redo는 기존 메커니즘 그대로.
8. **엔진 data setter 부분 갱신 금지** — `page.element.ts:1321`은 전체 교체로 고친다(§2.6).
   다른 필드의 `if (defined)` 조건부 갱신 패턴을 이 변경에 적용하지 않는다.
9. **DTO 변경 금지** — `page.setProps` op의 auto 복원은 inverse `pageNumber` 키
   생략으로 해결한다(§3 표).
10. **검증 스킵 금지** — §10의 스크립트/테스트 목록을 임의로 축소하지 않는다.

---

## 12. 구현 순서 (체크리스트)

1. [x] §0.1 RULES.md·layout-element AGENTS.md 로드.
2. [x] 엔진: `page-order.ts` + 테스트 + export (§2.1). — 7 테스트, `engine/index.ts` re-export.
3. [x] 엔진: §2.2·§2.3·§2.4·§2.5·§2.6·§2.7·§2.8·§2.9·§2.10 순서대로 적용. — 적용 파일은 §13.1.
4. [x] §3 감사 grep 실행 + 표의 필수 처리처 적용(layout-ui·pdf-gen). — 결과표 §13.2-3.
5. [x] `packages/layout-element` `pnpm build` (승인) + `pnpm tsc --noEmit` (엔진·layout-ui·pdf-gen). — build 성공, 3개 패키지 clean.
6. [x] 엔진 정합성 스크립트 §10-4 전부 green. — 결과 §13.3.
7. [x] layout-ui: `paper-size.ts` 추출 + `page-struct-dialog.tsx` 전환. — 중복 상수 0.
8. [x] layout-ui: `page-focus.ts` 순수 헬퍼 3종 + 테스트(밀기 행렬 포함). — 설계 3종 + 단일 소스 2종 추가(§13.2-7).
9. [x] layout-ui: `layout-editor.tsx` 핸들러 4종 + 다이얼로그 상태. — §13.2-9.
10. [x] 다이얼로그 3종 신규(§4.1.1·§4.4·제거 확인). — LOC 상한 분리를 위한 보조 4파일 포함(§13.1).
11. [x] `page-pane.tsx` 버튼·드래그·props + `editor-sidebar.tsx` 전달. — sidebar는 기존 `pagePane` spread로 전달되어 코드 변경 불필요.
12. [x] 테스트 전부 green + §10 전 항목 재확인. — 루트 단일 vitest 설정이 없어 패키지별로 실행(§13.3-5).

---

## 13. 구현 결과 기록 (2026-11-18)

> 이 섹션은 설계 문서의 실행 기록이다. 설계 본문(§0~§12)과 충돌할 경우 **이 섹션의
> 편차 항목이 실제 구현**을 나타낸다. 커밋은 수행하지 않았다(루트·서브모듈 모두).

### 13.1 구현 파일 인벤토리

**`packages/layout-element` (git submodule)**

| 구분 | 파일 | 내용 |
| --- | --- | --- |
| 신규 | `src/engine/page-order.ts` | `resolvePageEffectiveNumbers` 단일 소스(DOM-free) |
| 신규 | `src/engine/page-order.test.ts` | §2.1 필수 7케이스 |
| 수정 | `src/engine/index.ts` | `export * from "./page-order"` |
| 수정 | `src/components/layout/document.element.ts` | `_collectPageEntries()` 신규, `layout()` 편입 정렬, `_layoutPageOrder()` 수집/정렬 교체, `_resolveCrossPageOwners()` 유효 번호화, data setter auto-fill 제거, `appendChildData` auto-fill 제거 |
| 수정 | `src/components/layout/page.element.ts` | `_pageNumber = data.pageNumber` 전체 교체(§2.6) |
| 수정 | `src/components/layout/frame.element.ts` | 스팬 소유 면 엔트리 id 전용 조회 |
| 수정 | `src/edit/span-edit-context.ts` | `pagesData`를 DOM 부분집합 → `engine.pageEngines` 전체로, owner/rowEls id 조회 |
| 수정 | `src/edit/insert-controller.ts` | 스팬 owner/rowEls id 조회 |
| 수정 | `src/edit/layout-edit-controller.ts` | `_applySpanPlacement` owner id 조회 |
| 수정 | `src/engine/cross-page-geometry.ts` | `buildRowTable` 자체 정렬/`numberedMax`/`nextVirtual` 삭제 → resolver |
| 수정 | `src/engine/z-order.ts` | 5개 폴백(`?? index+1`) 제거, `pageKeyOf` 유효 번호 인자화 |
| 수정 | `src/engine/document-engine.ts` | 행 테이블 단일 소스(`?? pageEngine.data.pageNumber` 제거) |
| 수정 | `src/types/layout/page.type.ts` | auto/explicit 계약 JSDoc 갱신 |
| 수정 | `scripts/verify-parked-layout.mjs` | auto-fill 제거에 맞춰 명시 번호(7) 전달 |
| 수정 | `docs/API.md`·`docs/ENGINE.md` | `pageNumber` 계약·슬롯 공식 문서 갱신 |

**`apps/layout-ui`**

| 구분 | 파일 | 내용 |
| --- | --- | --- |
| 신규 | `src/components/editor/page-edit-ops.ts` | `applyNumberAssignments`·`applyPushedNumbers`·`insertPage`·`reorderPageAsAuto`·`sortPages` |
| 신규 | `src/components/editor/page-edit-ops.test.ts` | 8 테스트 |
| 신규 | `src/components/editor/page-focus.test.ts` | 27 테스트(스트립/포커스/밀기/교차관여/배정) |
| 신규 | `src/components/editor/paper-size.ts` | `PAPER_SIZE_PRESETS`·`CUSTOM_PRESET_VALUE`·`findPresetName` 추출 |
| 신규 | `src/components/editor/popover/page-add-dialog.tsx` | §4.1.1 사양 다이얼로그 |
| 신규 | `src/components/editor/popover/page-add-form.tsx` | 기본/단/스타일 탭 폼(250 LOC 분리) |
| 신규 | `src/components/editor/popover/page-add-preview.tsx` | 읽기 전용 미리보기 + 폭 요약 |
| 신규 | `src/components/editor/popover/page-add-spec.ts` | 폼 초기화·검증·preview/spec 조립 순수 함수 |
| 신규 | `src/components/editor/popover/use-page-style-options.ts` | 폰트/색상 옵션 로더(3중 중복 회피) |
| 신규 | `src/components/editor/popover/page-number-dialog.tsx` | §4.4 일괄 면번호 편집 |
| 신규 | `src/components/editor/popover/page-remove-confirm.tsx` | §4.2 제거 확인 + 걸침 경고 |
| 수정 | `src/components/editor/page-focus.ts` | `toPageListItems` 유효번호화, `collectCrossPageInvolvedPageIds`, `pushDuplicateNumbers`, `assignPageNumbers`, `sortPagesByEffectiveNumbers` |
| 수정 | `src/components/editor/layout-editor.tsx` | 핸들러 4종, `commitPages`, 상태 6종, 다이얼로그 3종 + 경고 AlertDialog 2종, 포커스 예약 effect |
| 수정 | `src/components/editor/pane/page-pane.tsx` | 추가/제거/면번호 버튼, 3px 임계 단일 드래그 + 삽입선, props 확장 |
| 수정 | `src/components/editor/pane/frame-tree-model.ts` | 포커스 페이지 유효 번호 |
| 수정 | `src/components/editor/index.ts`·`popover/index.ts` | barrel export 추가 |
| 수정 | `src/components/page-struct/page-struct-dialog.tsx` | `paper-size` import 전환 |
| 수정 | `src/hooks/editor/use-page-focus.ts` | `applyFocusFromElement`가 `pages` 목록의 유효 번호 사용 |
| 수정 | `src/lib/editor-commands.ts` | `page.setProps` inverse 경고 추가(DTO 불변) |
| 수정 | `src/lib/layout-session-client.ts` | 숫자 id 조회 유효 번호 기준 |
| 수정 | `src/lib/layout-summary.ts` | 요약 면 번호 유효 번호 |

**`apps/pdf-gen`**

| 구분 | 파일 | 내용 |
| --- | --- | --- |
| 수정 | `src/document-pdf/extract-post-data.ts` | `createPageStream`에 유효 번호 배열 전달(`?? index+1` 제거) |

### 13.2 설계 대비 편차·보완 (실구현 기준)

1. **resolver 표기**: 설계 스니펫은 `export function`이지만 레포 규칙(`arrow-first`)에 따라
   `export const resolvePageEffectiveNumbers = (...) => ...`로 구현했다. 알고리즘은 §2.1과 동일.
2. **parked placeholder 위치 지정**: `_collectPageEntries()`는 `element`를 반환하지만,
   `_layoutPageOrder`의 실제 배치는 placeholder DOM 노드 기준이어야 한다. 수집 결과의
   `element`와 별도로 `nodeOf(entry)`가 `div[PARKED_PAGE_ATTR]`를 재조회해 위치를 기록한다
   (기존 `verify-page-reorder-parked.mjs` 계약 유지).
3. **`buildRowTable` 입력 전제**: 자체 정렬 삭제 후 모든 호출부가 **전체 페이지 집합을 문서
   배열 순서**로 전달함을 확인했다(`_resolveCrossPage`·`refreshForeignOverlayPreview`·
   `crossPagePrintSnippets`·`_convertSpanDescriptor`·`resolveCrossPage` 호출부).
4. **span 편집 컨텍스트의 부분집합 결함 보완(설계 §2.7의 필연적 후속)**:
   `buildSpanRowContext`가 마운트된 DOM 페이지만으로 `pagesData`를 만들면 parked 페이지가
   빠진 부분집합에 resolver가 적용되어 유효 번호가 어긋난다. 따라서 `pagesData`를
   `engine.pageEngines.map(pe => pe.data)`(전체, parked 포함)로 바꾸고, 행 엔트리→DOM 요소
   매핑은 pageNumber가 아닌 **page id**로 수행한다. `insert-controller`·`layout-edit-controller`·
   `frame.element`의 owner/rowEls 조회도 id 기반으로 통일했다.
5. **`appendChildData` auto-fill 제거의 파급**: 유일한 의존 호출처였던
   `scripts/verify-parked-layout.mjs`가 명시 `pageNumber`를 전달하도록 수정했다.
   `scripts/verify-page-model.mjs`는 `pageNumber`를 단언하지 않아 변경 불필요.
6. **`pushDuplicateNumbers` auto 밀기 기준**: 설계 §5-2-c대로 auto는 **현재 유효 번호+1**을
   사용한다. 초기 구현이 저장 `value`+1을 쓰면 앞 페이지 밀림으로 유효 번호가 커진 auto가
   제자리(+1이 현재 번호와 동일)에 머물러 고정점 루프가 수렴하지 않는 결함이 있어 수정했고,
   회귀 테스트(케이스 8)를 추가했다.
7. **단일 소스 2종 추가(설계에 명시되지 않은 보완)**: 페이지 배열 조작의 §4 공통 규칙(I-1)과
   §4.4-1 위치 배정을 컴포넌트마다 재구현하지 않도록 `page-focus.ts`에
   `sortPagesByEffectiveNumbers`·`assignPageNumbers`를 추가했다. `page-edit-ops.ts`는 이들을
   `PageData`(id optional)에 브리지하는 순수 계층이며 resolver/정렬을 재구현하지 않는다.
8. **드래그 핸들러 시그니처 확장**: `PagePaneProps.onReorderPages`는 설계 제안의
   `(orderedPageIds)` 대신 **`(orderedPageIds, draggedPageId)`**를 받는다. 브라우저 검증에서
   인접 두 페이지 맞교환 시 "제거 후 나머지 순서가 같아지는 첫 id"로 드래그 페이지를
   역추론하면 **드래그되지 않은 explicit 페이지를 auto로 전환해 번호를 소실**하는 버그가
   확인되어, 드래그 주체를 패널이 명시 전달하도록 변경했다. `findDraggedId` 역추론은 제거.
9. **다이얼로그 분리**: `page-add-dialog.tsx`의 250 순수 LOC 상한을 지키기 위해
   `page-add-spec.ts`(순수 조립/검증)·`page-add-form.tsx`(프레젠테이션)·
   `page-add-preview.tsx`(미리보기)·`use-page-style-options.ts`(폰트/색상 로더)로 분리했다.
   `page-add-preview.tsx`는 요구대로 `LayoutEditor role="viewer"`를 사용한다.
10. **스레드 무결성(§4.2-5)**: 제거 후 `stories[].textFrameIds`가 사라진 프레임을 참조하면
    `logger.warn`으로 기록만 하고 스토리/프레임을 자동 수정하지 않는다(묵시적 우회 금지).
    오너 에스컬레이션 대상으로 남긴다.
11. **`page.setProps` auto 복원 한계**: DTO 변경 금지에 따라 inverse는 `prior.pageNumber`가
    `undefined`일 때 키를 생략하고, `text.setProps`와 동일한
    `"page.setProps pageNumber inverse cannot express unset; client history owns rollback"`
    경고를 발화한다. 즉 에이전트 op의 auto 복원은 클라이언트 히스토리 소관이다.
12. **문서 갱신**: `PageData.pageNumber` JSDoc, `docs/API.md` 페이지 배치 설명,
    `docs/ENGINE.md` §14.1 용어/행·슬롯 공식을 auto 미저장·resolver 기준으로 갱신했다.

### 13.3 검증 결과 (실행 로그 기준)

1. **빌드**: `packages/layout-element`에서 `pnpm build` 성공(IIFE + React ESM + engine ESM,
   `dist` stamp 갱신). `dist`는 gitignore 대상이며 downstream은 이 빌드 산출물을 소비한다.
2. **타입체크**: `packages/layout-element`·`apps/layout-ui`·`apps/pdf-gen`에서
   `pnpm tsc --noEmit` 전부 clean.
3. **단위 테스트**
   - `layout-element`: **84 passed / 6 files** (`page-order` 7, `z-order` 55,
     `z-order-engine` 4, `cross-page-transition` 6, `frame-lock` 5, `table-structure-plan` 7).
   - `layout-ui`: **408 passed / 23 files**.
     신규: `page-focus` 27, `page-edit-ops` 8. 기존: `use-page-focus` 38,
     `frame-tree-model` 38, `layout-session-client` 43, `layout-editor-utils` 21,
     `editor-commands` 49, `frame-tree-pane` 24 등 전부 green.
   - `pdf-gen`: **40 passed / 7 files** (`extract-post-data` 8 포함).
4. **엔진 정합성 스크립트(§10-4)**
   - `verify-page-reorder-parked.mjs`: ALL PASS (parked 중 재배치·unpark 보존)
   - `verify-parked-layout.mjs`: ALL PASS (삭제 후 명시 번호 추가 포함)
   - `verify-document-edit.mjs`: 55 passed
   - `verify-progressive-layout.mjs`: ALL PASS
   - `verify-cross-page-overlap.mjs`: 6 passed
   - `verify-cross-page-threading.mjs`: 17 passed
   - `verify-threading-virtualization.mjs`: ALL PASS (§2.8 pin 회귀)
   - `verify-thread-link.mjs`: 60 passed
   - `verify-cross-page-geometry.mjs`: 116 passed (§2.7 해석 일원화)
5. **루트 테스트**: 루트에는 단일 vitest 설정이 없어 `pnpm vitest run`을 그대로 실행할 수
   없다. §10의 취지를 패키지별 실행(layout-element/layout-ui/pdf-gen)으로 충족했다.
   `apps/system-ui`는 변경하지 않았고 해당 패키지 테스트는 실행 범위에서 제외했다.
6. **브라우저 스모크(layout-ui dev, `/dev-playground`)**
   - 페이지 추가(auto) → 2면, 제거(선택 1면) → 1면.
   - 면 번호 1→5(explicit), auto 페이지 추가 → 유효 6.
   - 드래그: auto 6면을 explicit 5면 앞으로 이동 → 표시 1/5, **explicit 5 보존**.
   - 중복 밀기: 5면 충돌 → 미리보기 `5 → 6` 확인 후 적용 → 5/6.
   - undo(`Ctrl+Z`) → `[auto, explicit 5]` 복원, redo(`Ctrl+Shift+Z`) → 5/6 복원.
   - 콘솔 오류는 백엔드 미기동에 따른 `/api/*` 401뿐이며 이번 변경과 무관.

### 13.4 잔여 리스크 / 후속

1. **드래그 자동화 테스트 부재**: `page-pane.tsx`의 pointer 이벤트 드래그는 자동 테스트
   하네스가 없어 브라우저 스모크로만 검증했다. 순수 연산(`reorderPageAsAuto`)은 단위 테스트로
   고정되어 있으나, 패널의 임계값·클릭 억제·삽입선 계산은 회귀 테스트가 없다.
2. **걸침 경고 UI 경로**: `collectCrossPageInvolvedPageIds`는 단위 테스트(owner/target/행
   경계/중첩 제외)로 검증했으나, 실제 걸침 문서에서 제거/드래그 경고 다이얼로그를 띄우는
   브라우저 시나리오는 수동 검증하지 않았다.
3. **스레드 잔류 참조**: 페이지 제거 시 경고만 하며, 실제 스토리 정리 정책은 오너 결정이
   필요하다. 자동 정리는 구현하지 않았다.
4. **`page.setProps` auto 복원 불가**: DTO가 unset을 표현하지 못하므로 에이전트 op 기반
   auto 복원은 클라이언트 히스토리에 의존한다(경고 발화).
5. **자동 번호 안정성**: `pushDuplicateNumbers`는 고정점 루프이며 `pages.length² + 100`회
   상한 초과 시 `Error`를 던진다. 현재 테스트 매트릭스에서는 수렴하지만, 극단 입력은
   호출부에서 오류 처리하지 않는다(핸들러는 이벤트 핸들러이므로 콘솔 예외로 노출됨).
6. **`collectCrossPageInvolvedPageIds` 과잉 경고 허용**: 설계 §6에 따라 과잉 경고는 허용,
   누락은 불허로 구현했다. 따라서 일부 경우 불필요한 경고가 표시될 수 있다.
7. **서브모듈 상태**: `packages/layout-element` 변경분은 서브모듈 작업 트리에 있으며
   커밋하지 않았다. 루트에서 배포/PR 전 서브모듈 커밋과 `dist` 재빌드가 필요하다.
8. **문서 동기화**: `docs/page-manage.md`(이 문서)는 루트에서 untracked 상태다.
