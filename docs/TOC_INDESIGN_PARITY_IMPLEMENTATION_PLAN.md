# 자동 목차(TOC) InDesign 정합 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-16 (Asia/Seoul)
> **문서 성격:** 현재 구현·UI 규칙·리본 재분석 결과 + InDesign 대비 갭 해소를 위한 단계별 구현 계획
> **대상 기능:** 자동 목차(TOC) — 생성·스타일·갱신·배치·PDF 북마크/하이퍼링크·프리플라이트
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `apps/pdf-gen`
> **기준 문서:** `docs/DTP_INDESIGN_GAP_ANALYSIS.md` §5 · `docs/LONG_DOCUMENT_AND_NOTE_EDITING_INTEGRATED_IMPLEMENTATION_AND_VERIFICATION_REPORT.md` · `RULES.md` · `AGENTS.md` · `packages/layout-element/RULES.md` · `packages/ui/RULES.md`
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign 표준**을 최우선 기준으로 따른다. 구현 중 의문이 생기면 추측·축약하지 말고 InDesign 실제 동작을 기준으로 결정한다.
> **상태:** 구현·2차 독립 검증 보완 완료 (`verify:engine` 통과, `packages/layout-element` dist 재빌드 완료 — 브라우저 수동 확인·커밋 대기).

---

## 0. 이 문서를 읽는 방법

1. **§1** 현재 구현·UI 규칙·리본을 사실로 기록한다(파일·심볼 기준).
2. **§2** 이 계획의 기준이 되는 InDesign 동작을 **검증 출처와 함께** 기록한다. "미검증(U-*)" 항목은 InDesign 실물에서 확인하지 못해 명시적 채택을 표기한 것이다.
3. **§3** 항목별 갭 표 + **이전 갭 분석 정정**을 기록한다.
4. **§4** 대상 설계(타입·엔진 API·명령·UI·PDF)를 정확한 코드로 제시한다.
5. **§6** 작업 단위(WU)를 최대한 세분화해, 각 WU의 파일·변경·테스트·완료 조건을 기술한다.

---

## 0.1 필수 행동 수칙 (MANDATORY)

1. **근사 구현 금지**: 정규식으로 목차를 대충 조립하거나, 프레임 첫 페이지 번호로 스레드 내부 제목의 페이지 번호를 대체하는 등 조판 수학을 생략한 구현 금지. 모든 좌표·오프셋·페이지 번호는 엔진 단일 소스에서 계산한다.
2. **중복 구현 금지**: 목차 구간의 프레임 로컬 히트 매핑(`collectRangeHits`)·문단 목록 번호(`resolveParagraphListMarkerTexts`)·스타일 목록 헬퍼(`getDocumentStyleItems`) 등 기존 유틸리티를 재사용한다. 새 순회·새 해석 경로를 만들지 않는다.
3. **엔진-우선 & DOM–Node 100% 패리티**: 브라우저 DOM/Canvas에 의존하는 로직 금지. `packages/layout-element/src/engine/`는 DOM-free(`scripts/verify-engine-node.mjs`·`verify-engine-dom-free.mjs` 통과 필수).
4. **단일 소스**: 목차의 "생성 결과(항목 텍스트·레벨·대상 페이지·텍스트 구간)"는 인스턴스 스냅샷 하나가 소유하고, PDF 북마크·하이퍼링크가 이를 읽는다(§4.2).
5. **Undo/Redo**: 복합 작업은 1회 `EditManager._commitDocumentMutation` = 1 Undo 스냅샷.
6. **`RULES.md`/`AGENTS.md` 규약**: `strict`, `any` 금지, type-first·arrow-first, `exactOptionalPropertyTypes` 조건부 스프레드, `createLogger` 사용, 배럴 규약(`index.ts`로만 집계, 비배럴 패스스루 재수출 금지), `omit-when-*` 직렬화 byte-identity, UI는 `@publix/ui` 단일 소스 + `SelectValue`는 `items` prop/children 함수로 라벨 표시.
7. **커밋 금지**: 사용자 명시 요청 시에만. `packages/layout-element`는 git 서브모듈이다(변경 커밋은 서브모듈 내 별도).
8. **패키지 변경 승인**: `packages/layout-element` 수정은 사용자 승인 후 착수. `dist` 재빌드(`pnpm build`)는 사전 승인 필요(§5).

---

## 1. 현황 분석 (현재 구현·UI 규칙·리본)

### 1.1 구현 파일 인벤토리

**`packages/layout-element`**
| 파일 | 역할 |
|---|---|
| `src/types/layout/toc.type.ts` | `TocPageNumberPosition`·`TocEntryMapping`·`TocStyleDefinition`·`TocInstanceData` |
| `src/types/layout/document.type.ts` | `DocumentData.tocStyles`/`tocInstances` |
| `src/types/layout/thread.type.ts` | `StoryData.role?: "body"\|"endnote"\|"toc"\|"index"` |
| `src/types/layout/index.ts` | TOC 타입 재수출 |
| `src/engine/toc-engine.ts` | `collectTocEntries`·`buildTocStoryPayload`·`generateOrUpdateToc`·`isTocOutOfDate`·앵커 부착 |
| `src/engine/toc-engine.test.ts` | 3개 테스트 |
| `src/engine/cross-ref-engine.ts` | `resolveParagraphLocationInDocument`·`collectCrossReferenceLinkRects`·(내부) `collectRangeHits`·`TokenRangeHit` |
| `src/engine/document-walker.ts` | `collectTextFramesInReadingOrder`·`buildStoryByFrameId`·`splitInlineContentIntoBlocks`·`extractPlainParagraphText`·`resolveStoryBlockPageIndex` |
| `src/engine/paragraph-list-marker.ts` | `resolveParagraphListMarkerTexts` |
| `src/engine/page-order.ts` | `resolvePageEffectiveNumbers`·`resolvePageEffectiveSections` |
| `src/edit/edit-manager.ts` | `generateToc`(7387)·`updateToc`(7402)·`upsertTocStyle`(7429)·`deleteTocStyle`(7444)·`_ensureStoryHasTextFrame`(7345)·`_commitDocumentMutation`(6892) |
| `src/edit/long-doc-edit-commands.test.ts` | TOC 1-Undo 검증(346) |
| `src/engine/document-normalize.ts` | 장문 리스트 배열 복사(502) |
| `src/components/layout/document.element.ts` | `tocStyles`/`tocInstances` 화이트리스트(151~155, 378~382, 1918~1922, 2128~2132) |
| `src/constants/defaults.ts` | `RIGHT_INDENT_TAB_CHAR`(`\t`, 134)·`NORMAL_TAB_CHAR`(`\uE000`, 157)·`INLINE_MARKER_SENTINEL`(`\uFFFC`, 454) |

**`packages/layout-editor`**
| 파일 | 역할 |
|---|---|
| `src/components/dialog/toc-dialog.tsx` | 생성 대화상자(스타일 Select + 새 스타일/편집/삭제 + 생성). `resolveTocPlacedTargetFrameId` |
| `src/components/dialog/toc-style-dialog.tsx` | 스타일 편집기(이름·제목·제목 스타일·포함 스타일 행·체크박스 5종) |
| `src/components/dialog/index-style-options.ts` | `NONE_STYLE_VALUE`·`getDocumentStyleItems`·`toOptionalStyleName` |
| `src/lib/separator-encoding.ts` | `encodeSep`/`decodeSep`(`\\t`↔`NORMAL_TAB_CHAR`만) |
| `src/components/ribbon/long-doc-ribbon-group.tsx` | "참조" 리본 그룹 — 목차 드롭다운 2항목(생성/스타일, 업데이트) |
| `src/components/toolbar/editor-ribbon.tsx` | `onOpenTocDialog`/`onUpdateToc` prop 전달(156~157, 392~393) |
| `src/components/layout-editor.tsx` | TOC 다이얼로그 상태·배선(800, 3920~3923, 4792~4798) |
| `src/components/features/features.ts` | `toc` 피처 플래그(기본 true, DTP/NEWSPAPER 프로파일) |
| `src/lib/preflight/rules/toc-out-of-date.rule.ts` | `toc-out-of-date` 규칙 |
| `src/lib/preflight/rules/index.ts` | 규칙 레지스트리(현재 34개) |
| `src/lib/editor-commands.ts` | `toc.generate`/`toc.update`/`toc.setStyle`/`toc.deleteStyle` execute·preflight(2022~2041, 3123~3154, 3398~3404) |

**`packages/dto`**
| 파일 | 역할 |
|---|---|
| `src/agent/layout-op.schema.ts` | `TocGenerateOpSchema`(571)·`TocUpdateOpSchema`(578)·`TocSetStyleOpSchema`(584)·`TocDeleteStyleOpSchema`(802) |
| `src/agent/tool-catalog.ts` | `layout.toc.generate`/`update`/`setStyle`/`deleteStyle`(584~606, 729~734) |
| `src/agent/tool-catalog.test.ts` | `expect(EDITOR_TOOL_SPECS).toHaveLength(62)`(13) |

**`apps/pdf-gen`**
| 파일 | 역할 |
|---|---|
| `src/document-pdf/extract-post-data.ts` | `extractCrossRefLinkAnnotations`(300)·`extractTocPdfOutlines`(317) |
| `src/document-pdf/render-pdf.ts` | `PdfOutlineNodeSpec`(99)·`PdfLinkAnnotationSpec`(105)·`applyPdfOutlines`(905)·`applyPdfLinkAnnotations`(975) |
| `src/document-pdf/footnote-pdf.test.ts` | `/Link /GoTo`·`/Outlines` end-to-end(81, 목차 fixture 101~120) |
| `src/document-pdf/long-doc-byte-identity.test.ts` | 피처 미사용 문서 byte-identity |

### 1.2 현재 데이터 모델

```ts
export type TocPageNumberPosition = "after" | "before" | "none";

export type TocEntryMapping = {
  sourceStyleName: string;
  level: number;                      // 1..9
  entryStyleName?: string;            // 생성 항목 문단 스타일 이름
  pageNumberPosition?: TocPageNumberPosition; // 기본 'after'
  pageNumberStyleName?: string;
  betweenEntryAndNumber?: string;     // 기본 NORMAL_TAB_CHAR. `\t`(우측밀기 탭) 금지
  betweenStyleName?: string;
  sortAlphabetically?: boolean;
};

export type TocStyleDefinition = {
  id: string;
  name: string;
  title: string;
  titleStyleName?: string;
  entries: TocEntryMapping[];
  replaceExisting?: boolean;          // 기본 true
  includeHidden?: boolean;            // 기본 false
  includeListNumbering?: boolean;     // 기본 true (boolean만)
  createTextAnchors?: boolean;
  createPdfBookmarks?: boolean;
};

export type TocInstanceData = {
  id: string;
  tocStyleId: string;
  storyId: string;
  sourceHash: string;
};
```

### 1.3 현재 엔진 동작 요약

1. `collectTocEntries(doc, tocStyle, documentEngine?)`: 페이지 순 → 프레임 읽기 순(위→아래/좌→우) → 문단 블록의 유효 `styleName`이 `entries` 매핑에 있으면 수집. `includeHidden===true`일 때만 `visible===false` 프레임 포함. 목록 번호(`includeListNumbering !== false`)를 항목 텍스트 앞에 결합. 동일 레벨의 `sortAlphabetically===true` 연속 블록은 `Intl.Collator("ko-KR")`로 계층 정렬.
2. `buildTocStoryPayload(doc, tocStyle, documentEngine?)`: 제목 문단 + 항목별 `(텍스트 | 번호 | 구분자)` 조립 + `sourceHash`(fnv1aHex).
3. `generateOrUpdateToc(doc, tocStyleId, targetStoryOrFrameId?, documentEngine?)`: `replaceExisting !== false`이고 동일 `tocStyleId` 인스턴스가 있으면 그 스토리 `content`/`paragraphs`를 제자리 교체(스토리 소실 시 같은 id로 재생성). 없으면 새 `role:'toc'` 스토리 생성.
4. `EditManager.generateToc` → `_ensureStoryHasTextFrame`로 **첫 페이지에 자동 프레임** 생성(Place Gun 아님).
5. `extractTocPdfOutlines(doc, docEngine)`(pdf-gen): **내보내기 시점에 재수집**해 레벨 계층 `/Outlines` 트리 생성.

### 1.4 현재 코드 경로 기준 결함·한계 (정적 확인)

- **C-1**: `updateToc`는 스타일 단위로 `generateOrUpdateToc`를 호출하는데, `replaceExisting === false` 스타일은 기존 인스턴스를 갱신하지 않고 **새 스토리·새 프레임을 추가로 생성**한다(기존 목차가 중복 생성됨).
- **C-2**: `deleteTocStyle` 후 기존 인스턴스는 `tocStyleId`가 dangling이 되고, `isTocOutOfDate`는 `false` 반환(영원히 최신으로 간주), `extractTocPdfOutlines`는 해당 스타일을 못 찾아 **북마크를 조용히 누락**한다.
- **C-3**: 구분자 입력은 `separator-encoding.ts`가 `\\t`만 디코딩하므로 **우측 들여쓰기 탭(`RIGHT_INDENT_TAB_CHAR`)을 표현할 수 없다**(`toc.type.ts` 주석도 `\t` 금지). 우측 정렬 페이지 번호를 만들 수 없음.
- **C-4**: 번호 문단은 boolean만(`includeListNumbering`) — "번호만 포함 / 번호 제외" 3분기 없음.
- **C-5**: Run-in(한 문단 이어쓰기) 없음.
- **C-6**: Entry Style `[Same Style]`(원본 문단 스타일 그대로) 표현 없음(미지정 = 프레임 기본 스타일뿐).
- **C-7**: TOC 항목 → 원본 하이퍼링크(클릭 이동)가 없음(북마크 아웃라인만 존재).
- **C-8**: 배치는 "지정 프레임 또는 첫 페이지 자동 프레임"뿐 — InDesign의 **Place Gun(loaded text cursor) 배치**가 없음(`API.md`도 "Place Gun 대신"이라 명시).
- **C-9**: 정렬 로캘 `ko-KR` 하드코딩(문서 기본 언어 개념 없음).
- **C-10**: UI가 InDesign 대화상자 구조와 다름 — 이중 목록(포함/다른 스타일) 없음, 항목별 설정이 행 단위로 평면화, 수준 기본값이 `prev.length + 1`(InDesign은 "직전 항목보다 한 수준 아래"), 옵션 영역이 More Options로 접히지 않음.
- **C-11**: TOC 스타일 **관리 대화상자**(New/Edit/Delete/Load) 없음 — 생성 대화상자 안에 임베드된 편집기뿐.
- **C-12**: 리본 진입점 2개뿐(생성/업데이트) — "목차 스타일…" 관리 진입점 없음.
- **C-13**: `collectTocEntries`가 `buildStoryByFrameId(doc, ["toc", "index"])`를 써서 **`endnote` 역할 스토리를 제외하지 않는다**(`toc-engine.ts` 157). 상호 참조(`["toc","index","endnote"]`, `cross-ref-engine.ts` 691)와 색인(`EXCLUDED_INDEX_STORY_ROLES`, `index-location.ts` 19)은 `endnote`를 제외한다. 미주 스토리의 문단이 목차 매핑 스타일을 쓰면 **파생(미주) 텍스트가 목차 항목으로 수집**될 수 있다(일관성 결함). (관련 관찰: `index-engine.ts` 246도 동일하게 `["toc","index"]`만 제외 — 색인은 안정화된 별도 기능이므로 이 계획 범위 밖, 별도 추적.)
- **C-14**: PDF 북마크가 **내보내기 시점에 `collectTocEntries`로 재수집**된다(`extract-post-data.ts` 317). 문서 편집 후 목차를 갱신하지 않은 채 내보내면, 북마크(최신 제목·페이지)와 화면의 목차 텍스트(구버전)가 불일치한다 — InDesign은 "목차는 스냅샷"이고 갱신 전까지 북마크도 구버전을 유지한다.

### 1.5 UI 규칙 요약 (본 계획의 UI WU가 따를 것)

- **`packages/ui` 단일 소스**: shadcn/ui 프리미티브(`Button`·`Dialog`·`Select`·`Checkbox`·`Input`·`Label`·`UnitInput`·`DropdownMenu`)는 `@publix/ui`에서만 import. 앱 로컬 `components/ui` 금지. 복합(composite) 컴포넌트는 `packages/layout-editor`의 dialog 디렉터리에 둔다.
- **밀도 스케일**(`packages/ui/RULES.md#density`): 폼·다이얼로그는 `h-6`(default)·`text-xs`·`px-1.5`·`py-0`; 버튼은 `size="sm"`(h-5) 또는 기본; 아이콘 `size-3`/`size-3.5`; 메뉴 행 `py-1 text-xs`.
- **`SelectValue` 라벨 규칙**(`RULES.md#select`): 정적 옵션은 `items` prop, 동적은 children 함수로 라벨 표시. raw 값(빈) 표출 금지.
- **오버레이 z-index**: dialog 오버레이는 `z-100000`(변경 금지). 목차 기능은 레이아웃 데이터 z-index를 쓰지 않는다.
- **배럴**: `dialog/index.ts`에서 신규 다이얼로그 `export *`.

### 1.6 리본 요약 (현재)

`LongDocRibbonGroup`("참조" 그룹, `RibbonGrid cols={2}`): 목차 드롭다운(`RibbonLabelButton` + `DropdownMenu`) 2항목 — "목차 생성 / 스타일…"(→ `onOpenTocDialog`), "목차 업데이트"(→ `onUpdateToc`). 피처 플래그 `features.toc`로 진입점 게이팅. InDesign 대응: `Layout > Table of Contents…` / `Layout > Update Table of Contents` / `Layout > Table of Contents Styles…` — 현재는 Styles 진입점이 없다.

### 1.7 목차 ↔ 상호참조·각주/미주 연동 지점 (코드 검증)

목차는 독립 기능이 아니라 "장문 문서" 그룹(각주/미주·상호참조·색인·목차)과 아래 지점에서 **이미 연동**되어 있다. 이 계획의 WU는 이 연동을 깨지 않아야 하며, 관련 수정은 해당 WU에 반영한다.

1. **파생 스토리 제외 규약(공유)**: `document-walker.ts`의 `buildStoryByFrameId(doc, excludeRoles)`가 단일 프리미티브이고, 각 엔진이 역할 제외 목록을 전달한다.
   - `note-numbering.ts` 86: `DERIVED_STORY_ROLES = ["toc","index","endnote"]` → **각주/미주 번호 스캔이 목차 스토리를 제외**한다(목차 안에 참조 마커를 넣어도 번호가 부여되지 않음 — 목차 스토리는 파생 표면).
   - `cross-ref-engine.ts` 691: `["toc","index","endnote"]` → **상호참조 문단 대상 수집이 목차 스토리를 제외**한다(생성된 목차의 문단을 상호참조 대상으로 선택할 수 없음).
   - `toc-engine.ts` 157: `["toc","index"]` — **`endnote` 누락**(C-13). 이 계획이 WU-03에서 `["toc","index","endnote"]`로 정정.
2. **문단→페이지 위치 해석 단일 소스(재사용)**: `toc-engine.ts` 22가 `cross-ref-engine.ts`의 `resolveParagraphLocationInDocument`를 **직접 import**해 목차 항목의 페이지 번호를 산출한다. 즉 목차·상호참조가 같은 페이지 번호 해석기(`resolvePageEffectiveNumbers`/`resolvePageEffectiveSections`)를 공유한다 — §10의 "섹션 번호/접두사" 후속은 목차·상호참조·색인이 함께 이득을 본다.
3. **텍스트 앵커 레지스트리 공유**: `attachTextAnchorsForToc`(toc-engine.ts 377)는 `createTextAnchors`일 때 `doc.textAnchors`에 `ta-toc-*` 앵커를 추가한다. 이 레지스트리는 상호참조의 `destinationType: "textAnchor"` + `targetAnchorId`가 읽는 **동일 레지스트리**다(`resolveTextAnchorLocationInDocument`가 해석). 따라서 **목차가 만든 앵커는 상호참조의 목적지가 될 수 있고, 그 역도 성립**한다. 앵커는 결정론적 id로 중복 추가만 방지하고 **제거하지 않는다**(InDesign `makeAnchor` 목적지 미제거 패리티 — §2.2).
4. **고아 정리 상호작용**: `document-cleanup.ts`의 `pruneOrphanedLongDocEntries`는 `footnotes`/`endnotes`/`indexMarkers`/`textAnchors`/`crossReferences`를 정리하지만 **`tocInstances`/`tocStyles`는 정리하지 않는다**(목차 인스턴스·스토리는 보존 — 기존 "스토리 소실 시 재생성" 테스트). 목차가 만든 `ta-toc-*` 앵커는 소스 스토리에 인라인 참조(`\uFFFC`+`textAnchorId`)가 있으므로 고아로 제거되지 않는다.
5. **링크 rect 헬퍼 재사용(계획)**: 이 계획의 WU-08은 목차 항목 하이퍼링크 rect를 상호참조 링크의 `collectRangeHits`/`collectHitRectGroups`로 산출한다 — 목차와 상호참조가 같은 "스토리 절대 오프셋 → 프레임 로컬 rect" 경로를 공유하게 된다(중복 구현 금지).
6. **프리플라이트·편집 명령 그룹 공존**: `toc-out-of-date`는 `cross-ref-status`/`index-out-of-date`/`footnote-overset`과 같은 `document-reference` 카테고리 규칙이며, `editor-commands.ts`의 `toc.*`/`xref.*`/`index.*`/`footnote.*`가 같은 `_commitDocumentMutation`·`pushSnapshotRollbackWarning` 경로를 쓴다. 이 계획이 추가하는 `toc-style-missing`(WU-28)도 이 그룹 규칙으로 등록한다.

> **설계 원칙**: 목차는 이 연동 지점을 "파생 스토리 제외 + 단일 소스 해석기 재사용"으로 유지한다. 목차 스토리는 각주/미주 번호·상호참조 대상에서 계속 제외하고, 목차가 만든 앵커만 상호참조 목적지로 흐른다.

---

## 2. InDesign 기준 동작 (검증됨)

아래는 Adobe 공식 Help(2024/2026 갱신)·Adobe Community(ACP/Expert 답변)·CreativePro·CS3 Bible에서 교차 확인한 사실이다.

### 2.1 Layout > Table of Contents… 대화상자 옵션 (전문)

출처: [Adobe Help — Create a table of contents](https://helpx.adobe.com/africa/indesign/using/creating-table-contents.html) (Jun 17, 2024 전문), [Customize TOC styles](https://helpx.adobe.com/indesign/desktop/indexes-and-references/add-a-table-of-contents/customize-toc-style.html) (Jun 2, 2026).

| 컨트롤 | 의미 |
|---|---|
| **TOC Style** | 저장된 설정 세트 선택. 미저장 `[Default]`도 있음(전문가들은 "설정이 1회만 적용되고 다음 업데이트에 유실"되는 결함 경로로 지목 — [Adobe Community](https://community.adobe.com/questions-671/indesign-table-of-contents-resets-to-previous-settings-864530)) |
| **Title** + **Style** | 목차 상단 제목 텍스트 + 제목 문단 스타일 |
| **Include Paragraph Styles ↔ Other Styles** | 이중 목록. Other Styles에서 더블클릭(또는 `Add` 버튼)으로 Include로 이동, `Remove`로 제거 |
| **Entry Style** | 포함된 각 소스 스타일의 생성 항목에 적용할 문단 스타일. `[Same Style]` 옵션 존재(원본 문단 스타일 그대로 — [adobetoldme.com 대화상자 텍스트](https://adobetoldme.com/id/page/807)) |
| **Level** | 계층(1..n). 기본값 = "직전에 추가한 항목보다 한 수준 아래". 화면 표시·가나다 정렬·**북마크 계층**에만 영향, 본문 들여쓰기는 항목 문단 스타일이 담당 |
| **Page Number** | `After Entry` / `Before Entry` / `No Page Number` 3종 + 오른쪽 **Style**(페이지 번호 문자 스타일) |
| **Between Entry And Number** | 기본 `^t`(탭). 팝업에서 특수문자(**Right Indent Tab**, **Em Space** 등) 선택 가능. 오른쪽 **Style**(구분자 문자 스타일). "탭이면 항목 문단 스타일의 탭 리더(tab leader)가 나타난다" |
| **Sort Entries in Alphabetical Order** | 포함 스타일 단위. 정렬 순서는 **문서 기본 언어** 결정(Character 패널 Language, 선택 없음 = 문서 기본값). 중첩 항목은 상위 그룹 내에서 정렬 |
| **Create PDF Bookmarks** | 기본 선택. PDF 내보내기 시 Bookmarks 패널로 |
| **Run-in** | 모든 항목을 한 문단으로, 항목 사이 `; `(세미콜론+공백) |
| **Replace Existing Table Of Contents** | 기존 목차 스토리 교체. 끄면 추가 목차 생성 |
| **Include Text On Hidden Layers** | 숨겨진 레이어의 문단 포함(레이어 개념) |
| **Include Book Documents** | 책에 속할 때만 활성화(북 전체 단일 목차 + 북 페이지 재번호). 비책 문서에서는 비활성(dimmed) |
| **Remove Forced Line Break** | 강제 줄바꿈(Shift+Enter) 제거 |
| **Numbered Paragraphs** | `Include Full Paragraph` / `Include Number Only` / `Exclude Numbers` 3분기 |
| **Make text anchor in source paragraph** | `TOCStyle.makeAnchor`(InDesign CC v9 도입). 원본 문단에 명명 텍스트 앵커(`_idTOCAnchor-n`) 생성 — EPUB 멀티레벨 TOC용. 이 옵션과 무관하게 **TOC 생성 시 하이퍼링크는 항상 추가**됨 |
| **Save Style** | 현재 대화상자 설정을 TOC 스타일로 저장 |
| **OK** | loaded text cursor(Place Gun) 장전. 페이지 클릭/드래그로 배치 |

### 2.2 하이퍼링크·북마크 (전문)

출처: [Adobe Help — Add interactivity to TOCs](https://helpx.adobe.com/indesign/desktop/indexes-and-references/add-a-table-of-contents/add-interactivity-to-tocs.html), [Adobe Help — Bookmarks](https://helpx.adobe.com/uk/indesign/using/bookmarks.html), [Adobe Community](https://community.adobe.com/t5/indesign-discussions/help-indesign-book-toc-and-anchors-cross-reference/td-p/11029422) (Barb Binder, ACP), [Adobe Community — JS toc makeAnchor](https://community.adobe.com/questions-671/js-toc-makeanchor-868271) (Uwe Laubender, ACP).

- TOC 생성 시 `Create PDF Bookmarks`가 켜져 있으면 **항목 하이퍼링크가 자동 생성**된다. 대상 기본값은 원본 문단이 시작되는 **페이지**(`HyperlinkPageDestination`); `makeAnchor`를 켜면 추가로 명명 텍스트 목적지(`_idTOCAnchor-n`)가 생긴다(EPUB용). TOC가 만든 하이퍼링크는 `visible: false`.
- PDF 내보내기(대화형 또는 인쇄+`Include Bookmarks`/`Hyperlinks`)에서 **목차 항목 클릭 → 해당 절로 이동**한다.
- **북마크 계층은 TOC Level로 중첩**된다([CreativePro — Kelly Vaughn](https://creativepro.com/use-indesign-table-of-contents-to-make-pdf-bookmarks/): "Level 2 = bookmarks hierarchy에서 두 번째 수준", [Adobe Community — PDF bookmark levels](https://community.adobe.com/questions-671/pdf-bookmark-levels-don-t-match-indesign-toc-levels-897901): "This won't change the TOC, but it will update the bookmarks").
- "목차를 갱신하면 TOC가 만든 북마크는 **재정렬되어 Bookmarks 패널 끝으로 이동**한다" — 이는 수동 북마크와 섞일 때의 동작. 우리 제품은 수동 북마크 레지스트리가 없으므로 해당 없음(§10).

### 2.3 TOC Styles 관리 (Layout > Table of Contents Styles…)

출처: [Adobe Help — Import TOC styles](https://helpx.adobe.com/indesign/desktop/indexes-and-references/add-a-table-of-contents/customize-toc-style.html), [CS3 Bible (flylib)](https://flylib.com/books/en/1.58.1.79/1/), [CreativePro Forum — Loading TOC Style](https://creativepro.com/topic/loading-toc-style-from-another-document/).

- 버튼: **New / Edit / Delete / Load**(다른 InDesign 문서에서 스타일 불러오기). **Duplicate·Options·TOC Styles 패널·drag-to-apply는 없다**(이전 갭 분석의 해당 항목은 오류 — §3.2 정정).
- Load는 **다른 문서**에서 스타일을 가져온다. 가져온 스타일의 문단 스타일 이름이 현재 문서와 다르면 생성 전에 매핑을 수정해야 한다고 경고.

### 2.4 갱신 (Layout > Update Table of Contents)

출처: [Adobe Help — Generate and maintain TOCs](https://helpx.adobe.com/indesign/desktop/indexes-and-references/add-a-table-of-contents/generate-maintain-tocs.html), [Adobe Help — Create a table of contents](https://helpx.adobe.com/ca/indesign/using/creating-table-contents.html).

- 갱신은 **목차 텍스트 프레임을 선택(또는 커서 배치)한 상태**에서 실행. "여러 목차가 있으면 각 목차 프레임을 선택해 각각 갱신".
- **갱신은 저장된 TOC 스타일의 현재 설정**을 사용한다. 제목·포함 스타일·형식 변경은 **TOC 스타일을 편집**하고 갱신하면 반영된다.
- 갱신 시 목차 스토리에 직접 가한 수동 편집은 **덮어쓴다**.
- 전용 "out-of-date" 지시자는 Adobe Help에 없다(우리 `toc-out-of-date` 프리플라이트는 초과 구현이므로 유지).

### 2.5 미검증 항목 (InDesign 실물 확인 필요 — 채택값 명시)

| ID | 항목 | 이 계획의 채택 |
|---|---|---|
| U-1 | Run-in 단일 문단의 문단 스타일(여러 항목 스타일 상이 시) | **첫 항목의 Entry Style** 적용(결정적) |
| U-2 | Run-in에서 페이지 번호 표기 | **각 항목의 Page Number 설정을 그대로** 적용("Entry1^t1; Entry2^t2; ") |
| U-3 | 스타일 삭제 후 기존 목차 | **기존 스토리·북마크 스냅샷 유지**, 자동 갱신 불가 → 프리플라이트 경고 |
| U-4 | 오버셋(미배치) 원본 문단의 목차 페이지 번호 | **현행 유지**(스토리 첫 프레임 페이지) |
| U-5 | 마스터 페이지 텍스트의 목차 포함 | **현행 유지**(미포함 — 마스터는 런타임 투영) |
| U-6 | `Make text anchor` 기본값 | **끄기 유지**(현행 `createTextAnchors` 기본 false) |
| U-7 | Replace Existing의 교체 범위 | **같은 `tocStyleId`의 인스턴스**(현행; Adobe Help 문구는 "문서의 기존 목차 스토리 전부"로도 읽힘) |
| U-8 | 링크 생성 조건 | **`Create PDF Bookmarks`가 켜져 있을 때**(Adobe Help "Add interactivity" + Barb Binder 답변 기준) |

---

## 3. 갭 정리 (항목별)

| # | InDesign 항목 | 현재 | 처리(이 계획) |
|---|---|---|---|
| G1 | Between Entry And Number 특수문자(탭/우측 들여쓰기 탭/Em/En 공백 등) | `NORMAL_TAB_CHAR`만(우측 들여쓰기 탭 불가) | WU-02·WU-04·WU-20 (특수문자 허용) |
| G2 | 탭 리더(점선) 목차 | 엔진에 탭 정지점·리더 없음 | **후속(별도 기능)** §10 — 본 계획은 우측 들여쓰기 탭으로 우측 정렬만 지원 |
| G3 | Numbered Paragraphs 3분기 | boolean 1개 | WU-01·WU-04 |
| G4 | Run-in | 없음 | WU-01·WU-05 |
| G5 | Entry Style `[Same Style]` | 미지정만 | WU-01·WU-04 |
| G6 | 항목 하이퍼링크(클릭 이동) | 북마크만 | WU-08·WU-17 |
| G7 | Place Gun 배치 | 자동 프레임 | WU-12·WU-13·WU-14·WU-27 |
| G8 | TOC Styles 관리(New/Edit/Delete/Load) | 생성 대화상자 임베드 | WU-21·WU-22·WU-23·WU-25 |
| G9 | 갱신 = 선택한 목차 프레임의 스타일 | 전체/스타일 단위 | WU-09·WU-26 (인스턴스 단위) |
| G10 | 스타일 삭제 후 목차·북마크 유지 | 조용히 무효화(C-2) | WU-06·WU-28 (스냅샷 + 경고) |
| G11 | `replaceExisting=false` 갱신 | 중복 생성(C-1) | WU-06·WU-14 |
| G12 | Include Book Documents | 없음 | WU-01(필드·비활성 UI) + §9(북 턴) |
| G13 | 정렬 = 문서 기본 언어 | ko-KR 하드코딩 | WU-04(상수 단일 소스) + §10(후속: 텍스트 언어 속성) |
| G14 | Remove Forced Line Break | 없음(엔진에 강제 줄바꿈 개념 없음) | **후속** §10 (강제 줄바꿈 기능 도입 시 함께) |
| G15 | 섹션 번호/접두사 페이지 번호 | 페이지 번호는 정수만 | **후속** §10 (섹션 번호 기능 의존) |
| G16 | Load(다른 문서에서 스타일) | 없음 | **후속** §10 (호스트 문서 선택 API 필요) |
| G17 | Bookmarks/Hyperlinks 패널(수동 북마크) | 없음 | **후속** §10 (수동 북마크 레지스트리 기능) |

> **InDesign 항목이 아닌 순수 결함**은 §1.4에 별도 기록했다: C-13(미주 스토리 수집)은 WU-03, C-14(내보내기 시 북마크 재수집 불일치)는 WU-06·WU-17(스냅샷)에서 해소한다.

### 3.2 이전 갭 분석 정정 (이 문서가 기준)

| 이전 주장 | 정정 |
|---|---|
| "No Page Number (Suppress)" 4번째 옵션이 있음 | **없음.** Adobe Help는 3종만 문서화(§2.1). 이 계획에서 제외 |
| TOC Styles **패널**·Duplicate·Options…·drag-to-apply | **없음.** 대화상자 버튼은 New/Edit/Delete/Load(§2.3) |
| 자동 문단 스타일 생성("TOC 1, TOC 2…") | **현재 Adobe 안내는 "생성 전에 항목 문단 스타일을 미리 만든다"**(§2.1). 자동 생성은 하지 않음 |
| "목차 업데이트는 인스턴스 스냅샷 사용" | **아님.** 업데이트는 **현재 저장된 스타일**을 사용(§2.4) → `tocStyleId` 참조 모델이 올바름 |

---

## 4. 대상 설계 (단일 소스)

### 4.1 데이터 모델 (`packages/layout-element/src/types/layout/toc.type.ts` 최종형)

```ts
/**
 * 자동 목차(TOC) 데이터 모델.
 */

export type TocPageNumberPosition = "after" | "before" | "none";

/**
 * 생성된 목차 항목에 적용할 문단 스타일 참조 (InDesign Entry Style 메뉴).
 * - `sameAsSource`: [같은 스타일] — 원본 문단의 유효 문단 스타일을 그대로 적용.
 * - `named`: 문서에 정의된 문단 스타일 이름.
 * `entryStyle` 생략 = 문단 스타일 미지정(프레임 기본 스타일) — 레거시 호환 상태.
 */
export type TocEntryStyle =
  | { type: "sameAsSource" }
  | { type: "named"; styleName: string };

/** 번호 문단 처리 (InDesign Numbered Paragraphs). 생략 = `includeFullParagraph`. */
export type TocNumberedParagraphs =
  | "includeFullParagraph"
  | "includeNumbersOnly"
  | "excludeNumbers";

export type TocEntryMapping = {
  sourceStyleName: string;
  level: number; // 1..9
  entryStyle?: TocEntryStyle;   // omit-when-undefined (문단 스타일 미지정)
  pageNumberPosition?: TocPageNumberPosition; // 기본 "after"
  pageNumberStyleName?: string;
  /** 항목과 번호 사이 구분 문자열. 기본 `NORMAL_TAB_CHAR`. 특수문자는 §4.5. */
  betweenEntryAndNumber?: string;
  betweenStyleName?: string;
  sortAlphabetically?: boolean;
  /** @deprecated 레거시 `entryStyle` 표기. 쓰기 금지 — 읽기는 `resolveTocEntryStyle`만. */
  entryStyleName?: string;
};

export type TocStyleDefinition = {
  id: string;
  name: string;
  title: string;
  titleStyleName?: string;
  entries: TocEntryMapping[];
  replaceExisting?: boolean; // 기본 true (omit-when-default)
  includeHidden?: boolean;   // 기본 false (omit-when-default)
  numberedParagraphs?: TocNumberedParagraphs; // 기본 "includeFullParagraph"
  /** @deprecated 레거시 boolean. 쓰기 금지 — 읽기는 `resolveTocNumberedParagraphs`만. */
  includeListNumbering?: boolean;
  createTextAnchors?: boolean; // 기본 false (omit-when-default)
  createPdfBookmarks?: boolean; // 기본 true (omit-when-default; false만 기록)
  runIn?: boolean;           // 기본 false (omit-when-default)
  /** 북 문서 포함. omit-when-false. 북 미개방(현재)이면 엔진은 이 값을 읽지 않는다(소스 범위로 결정). */
  includeBookDocuments?: boolean;
};

/** 생성 시점의 목차 항목 스냅샷 — PDF 북마크·하이퍼링크·갱신 판정이 저장된 목차 텍스트와 일치하도록 하는 단일 소스. */
export type TocGeneratedEntry = {
  text: string;
  level: number;
  /** 원본 문단의 배치 페이지 인덱스(문서 배열 기준 0-based). 북 확장 시 결합 오프셋을 더한다(§9). */
  pageIndex: number;
  /** 목차 스토리 content 평문 기준 항목 텍스트 구간 [start, end) (하이퍼링크 rect용). */
  textRange: { start: number; end: number };
};

export type TocInstanceData = {
  id: string;
  tocStyleId: string;
  storyId: string;
  sourceHash: string;
  /** omit-when-empty. 생성·갱신 시 기록(레거시 인스턴스에는 없음 — pdf-gen이 폴백, §4.7). */
  generatedEntries?: TocGeneratedEntry[];
  /** omit-when-default(true). 생성·갱신 시 `style.createPdfBookmarks !== false`를 기록 — 스타일 삭제 후에도 북마크/하이퍼링크 생성 의도가 유지된다(U-3). */
  bookmarks?: boolean;
};

/** `EditManager.generateToc`/`saveTocStyleAndGenerateToc`의 배치 옵션. */
export type TocGenerateOptions = { placement?: "auto" | "place-gun" };

/** 해석 함수 (단일 소스 — 레거시 필드 읽기는 여기만). */
export const resolveTocEntryStyle = (
  entry: Pick<TocEntryMapping, "entryStyle" | "entryStyleName">,
): TocEntryStyle | undefined =>
  entry.entryStyle ??
  (entry.entryStyleName !== undefined
    ? { type: "named", styleName: entry.entryStyleName }
    : undefined);

export const resolveTocNumberedParagraphs = (
  style: Pick<TocStyleDefinition, "numberedParagraphs" | "includeListNumbering">,
): TocNumberedParagraphs => {
  if (style.numberedParagraphs !== undefined) return style.numberedParagraphs;
  return style.includeListNumbering === false ? "excludeNumbers" : "includeFullParagraph";
};

/**
 * PDF 상호작용(북마크·하이퍼링크) 게이트 단일 소스.
 * - 스냅샷(`generatedEntries`)이 있으면 인스턴스에 기록된 `bookmarks`(기본 true)를 따른다 — 스타일 삭제 후에도 유지(U-3).
 * - 레거시(스냅샷 없음)는 스타일의 명시적 `createPdfBookmarks === true`에만 의존한다(기존 동작 보존).
 */
export const isTocPdfInteractive = (
  doc: Pick<DocumentData, "tocStyles">,
  instance: Pick<TocInstanceData, "tocStyleId" | "generatedEntries" | "bookmarks">,
): boolean => {
  if ((instance.generatedEntries?.length ?? 0) > 0) {
    return instance.bookmarks !== false;
  }
  return doc.tocStyles?.find((s) => s.id === instance.tocStyleId)?.createPdfBookmarks === true;
};
```

### 4.2 엔진 API (`src/engine/toc-engine.ts` 최종형)

```ts
/** 목차 소스 문서 1건. 단일 문서 목차는 이 배열에 문서 1건을 담는다. */
export type TocSourceDocument = {
  doc: DocumentData;
  documentEngine?: DocumentEngine;
};

/** 목차 소스 범위 — 수집 순서 = 배열 순서(북에서는 북 순서). */
export type TocSourceScope = readonly TocSourceDocument[];

export const toTocSourceScope = (
  doc: DocumentData,
  documentEngine?: DocumentEngine,
): TocSourceScope => [{ doc, ...(documentEngine !== undefined && { documentEngine }) }];

export type CollectedTocEntry = {
  text: string;
  pageNumber: string;
  pageIndex: number;
  /** 소스 범위 내 문서 순번(단일 문서 0) — 북 확장에서 문서 식별에 사용. */
  documentIndex: number;
  level: number;
  mapping: TocEntryMapping;
  frameId?: string;
  storyId?: string;
  paragraphIndex: number;
  targetAnchorId?: string;
};

export type BuiltTocPayload = {
  entries: CollectedTocEntry[];
  content: (string | TextInlineData)[];
  paragraphs: ParagraphBlockStyle[];
  /** `entries[i]`와 1:1. 목차 스토리 content 평문 기준 [start, end). */
  entryTextRanges: ReadonlyArray<{ start: number; end: number }>;
  sourceHash: string;
};
```

핵심 함수 시그니처(구현은 §6 WU에 전체 코드):

```ts
export const DEFAULT_TOC_SORT_LANGUAGE = "ko-KR"; // 정렬 로캘 단일 소스(문서 언어 속성 도입 시 이 상수 소비 지점만 변경)

export const collectTocEntries = (scope: TocSourceScope, tocStyle: TocStyleDefinition): CollectedTocEntry[];
export const buildTocStoryPayload = (scope: TocSourceScope, tocStyle: TocStyleDefinition): BuiltTocPayload;
export const generateOrUpdateToc = (doc, tocStyleId, targetStoryOrFrameId?, documentEngine?): { doc, tocInstance, createdStory? } | null; // 시그니처 유지
export const refreshTocInstances = (doc, instanceIds, documentEngine?): { doc: DocumentData; refreshedCount: number } | null;
export const isTocOutOfDate = (doc: DocumentData, tocInstance: TocInstanceData, documentEngine?: DocumentEngine): boolean; // 시그니처 유지
export const collectTocEntryLinkRects = (doc, documentEngine): TocEntryLinkRect[];
export const needsTocPlacement = (doc: DocumentData, tocStyleId: string): boolean;
export const findTocInstanceForFrame = (doc: DocumentData, textFrameId: string | undefined): TocInstanceData | undefined;
export const resolveTocOutlineNodes = (doc, instance, documentEngine?): { title: string; level: number; pageIndex: number }[];
export const canonicalizeTocStyle = (style: TocStyleDefinition): TocStyleDefinition;
export const upsertTocStylePure = (existing: TocStyleDefinition[], style: TocStyleDefinition): TocStyleDefinition[];
```

### 4.3 구분자 특수문자 (단일 소스)

`packages/layout-element/src/constants/defaults.ts`에 추가:

```ts
/** InDesign 특수문자 공백 (구분자 프리셋). 폭은 폰트 글리프 기준(§10 리더 후속과 독립). */
export const EM_SPACE_CHAR = "\u2003";
export const EN_SPACE_CHAR = "\u2002";
export const NON_BREAKING_SPACE_CHAR = "\u00A0";

/** 목차 "항목과 번호 사이" 특수문자 프리셋 (InDesign 팝업 대응). 순서 = UI 노출 순서. */
export const TOC_SEPARATOR_PRESETS: readonly {
  id: "tab" | "rightIndentTab" | "emSpace" | "enSpace" | "nonBreakingSpace";
  char: string;
  inDesignCode: string; // UI 표시 코드(InDesign 메타문자)
}[] = [
  { id: "tab", char: NORMAL_TAB_CHAR, inDesignCode: "^t" },
  { id: "rightIndentTab", char: RIGHT_INDENT_TAB_CHAR, inDesignCode: "^y" },
  { id: "emSpace", char: EM_SPACE_CHAR, inDesignCode: "^m" },
  { id: "enSpace", char: EN_SPACE_CHAR, inDesignCode: "^n" },
  { id: "nonBreakingSpace", char: NON_BREAKING_SPACE_CHAR, inDesignCode: "^s" },
];
```

### 4.4 배치(Place Gun) 설계

- **원칙**: 생성 = "OK → loaded text cursor". 스토리는 **배치 시점에 1회 커밋으로 생성**(OK 시점에는 커밋하지 않음) → 취소(ESC/unload) 시 정리할 잔여물이 없다.
- `generateToc(styleId, targetFrameId?, { placement: "place-gun" })`:
  - 포커스가 비어 있고 스토리 미할당 프레임이면 즉시 그 프레임에 배치(기존 동작 유지).
  - `needsTocPlacement(doc, styleId) === true`이면 → `loadPlaceGun([{ contentType: "story", subType: "toc", title: \`목차: ${style.name}\`, sourceId: styleId, content: { role: "toc", tocStyleId: styleId } }])` 후 `null` 반환(생성 보류).
  - 이미 배치된 인스턴스가 있으면 제자리 갱신(기존 동작).
- Place Gun `story` 항목 배치:
  - 페이지 빈 영역 클릭 → 클릭 좌표 → 페이지 우하단 여백까지의 프레임(최소 `AUTO_STORY_FRAME_MIN_SIZE_MM`) 생성 + 스토리 연결.
  - 비어 있고 스토리 미할당 텍스트 프레임 클릭 → 그 프레임에 스토리 연결.
  - 1 커밋 = 1 Undo.
- 드래그로 크기 지정은 **미지원(클릭만)** — 배치 후 리사이즈로 보정(후속).

### 4.5 PDF (pdf-gen)

- `/Outlines`(북마크): **인스턴스 스냅샷(`generatedEntries`)** 기반, 노드 조회는 `resolveTocOutlineNodes`(단일 소스). 레벨 계층 그대로. 레거시 인스턴스(스냅샷 없음)는 기존 재수집 폴백. 생성 의도는 `TocInstanceData.bookmarks`가 기록(스타일 삭제 후에도 유지, U-3).
- `/Link /GoTo`(하이퍼링크): 스냅샷 `textRange` → `collectRangeHits` → `fe.getSelectionRects` → 항목 rect. 대상 = 스냅샷 `pageIndex`. 게이트 = `isTocPdfInteractive`.
- 단일 매퍼: `extractCrossRefLinkAnnotations`·`extractTocLinkAnnotations`가 같은 `linkRectsToAnnotations` 헬퍼를 쓴다.

### 4.6 명령(EditManager) 추가·변경

```ts
generateToc(tocStyleId: string, targetFrameId?: string, options?: TocGenerateOptions): TocInstanceData | null
saveTocStyleAndGenerateToc(tocStyle: TocStyleDefinition, targetFrameId?: string, options?: TocGenerateOptions): TocInstanceData | null // upsert + generate 1 커밋
updateToc(tocStyleId?: string): boolean // 의미 변경: "이 스타일의 모든 인스턴스 갱신" / 미지정 "모든 인스턴스"
upsertTocStyle(tocStyle: TocStyleDefinition): boolean // canonicalizeTocStyle 경유(기본값 omit)
deleteTocStyle(tocStyleId: string): boolean // 인스턴스·스토리는 유지(InDesign)
```

### 4.7 프리플라이트

- `toc-out-of-date` (기존, 유지).
- `toc-style-missing` (신규, warning): `tocInstances`의 `tocStyleId`가 `tocStyles`에 없으면 경고(자동 갱신 불가 — U-3).

---

## 5. 토폴로지·승인·검증 전략

- **`layout-element`는 dist로 소비**된다: `main: ./dist/layout-element.iife.js`, `module: ./dist/layout-element-react.mjs`, `types: ./dist/...`. `layout-editor`·`pdf-gen`·`cts/layout`은 `layout-element`를 **빌드 산출물**로 import한다.
- 따라서 **P1~P3(엔진·편집 명령)가 공개 API(타입·export)를 바꾼 뒤**에는 `packages/layout-element`에서 `pnpm build`(dist 재빌드)를 **사전 승인**받아야 P4~P6 다운스트림 검증이 유효하다. 승인 전에는 P4~P6을 "차단/미검증"으로 보고한다.
- 승인 대상(사용자 승인 필요): ① `packages/layout-element` 수정 착수, ② `packages/layout-element` `pnpm build`.
- 자동 실행 가능: 파일 읽기, `pnpm tsc --noEmit`, `pnpm vitest run {path}`, `pnpm verify:engine`, `pnpm verify:engine-dom-free`.

**패키지별 검증 명령**

| 패키지 | 명령 |
|---|---|
| layout-element | `pnpm tsc --noEmit` · `pnpm vitest run` · `pnpm verify:engine` · `pnpm verify:engine-dom-free` |
| layout-editor | `pnpm tsc --noEmit` · `pnpm vitest run` |
| dto | `pnpm tsc --noEmit` · `pnpm vitest run` |
| pdf-gen | `pnpm tsc --noEmit` · `pnpm vitest run` |
| cts/layout | `pnpm tsc --noEmit` |

**WU 의존 그래프**

```
P1(WU-01,02) → P2(WU-03..09) → P2 게이트(WU-10,11)
                                ↘ P3(WU-12..14) → P3 게이트(WU-16 build 승인)
                                                   ↘ P4(WU-17,18)  ┐
P5(WU-19) — 독립(dto, layout-element dist 불필요)                    ├ 병렬
P6(WU-20..31) — (dist 재빌드 후)                                       ┘
P7(WU-32) — 최종
```

---

## 6. 작업 단위(WU)

> 각 WU는 "목적 / 파일 / 변경(정확 코드) / 테스트 / 완료 조건 / 의존"으로 기술한다.
> 한 WU = 한 파일(또는 강결합된 한 그룹)을 편집하는 원자 작업. 완료 조건이 안 나오면 완료가 아니다.

### P0. 사전 점검

#### WU-00 기준선·승인

- **목적**: 착수 전 기준선 확보.
- **파일**: 없음(코드 변경 없음).
- **변경**: 없음.
- **테스트/검증**: 각 패키지에서 `pnpm tsc --noEmit`·`pnpm vitest run` 실행해 **현재 기준선이 통과함**을 기록. `packages/layout-element`에서 `pnpm verify:engine`·`pnpm verify:engine-dom-free` 통과 기록. `git status --short`로 작업 트리가 깨끗함을 확인.
- **완료 조건**: 기준선 명령 결과 로그 확보 + 승인 2건(① layout-element 수정, ② dist 빌드) 확인.
- **의존**: 없음.

### P1. 데이터 모델·상수

#### WU-01 `toc.type.ts` 타입·해석 함수·스냅샷

- **목적**: §4.1 최종형으로 확장. 레거시 필드 읽기 단일 소스(해석 함수) 확보.
- **파일**:
  - [MODIFY] `packages/layout-element/src/types/layout/toc.type.ts`
  - [NEW] `packages/layout-element/src/types/layout/toc.type.test.ts`
- **변경**: §4.1 코드를 그대로 적용.
  - `TocEntryStyle`·`TocNumberedParagraphs`·`TocGeneratedEntry`·`TocGenerateOptions` 추가.
  - `TocEntryMapping.entryStyle` 추가, `entryStyleName`은 `@deprecated` 유지.
  - `TocStyleDefinition.numberedParagraphs`·`runIn`·`includeBookDocuments` 추가, `includeListNumbering` `@deprecated` 유지.
  - `TocInstanceData.generatedEntries`·`bookmarks` 추가.
  - 해석 함수 `resolveTocEntryStyle`·`resolveTocNumberedParagraphs`·`isTocPdfInteractive` 추가.
- **테스트**(`toc.type.test.ts`):
  1. `resolveTocEntryStyle({ entryStyleName: "A" })` → `{ type: "named", styleName: "A" }`; `{ entryStyle: { type: "sameAsSource" }, entryStyleName: "A" }` → `{ type: "sameAsSource" }`(신형 우선); `{}` → `undefined`.
  2. `resolveTocNumberedParagraphs({})` → `"includeFullParagraph"`; `{ includeListNumbering: false }` → `"excludeNumbers"`; `{ numberedParagraphs: "includeNumbersOnly" }` → `"includeNumbersOnly"`(신형 우선).
  3. `isTocPdfInteractive`: 스냅샷 없음 + 스타일 `createPdfBookmarks` 미지정 → false; 스냅샷 없음 + `createPdfBookmarks: true` → true(레거시 폴백). 스냅샷 + `bookmarks` 미지정 → true(기본 true); 스냅샷 + `bookmarks: false` → false; 스냅샷 + 스타일 삭제 → true(스냅샷 유지).
- **완료 조건**: `packages/layout-element` `pnpm tsc --noEmit` 0 에러 + `pnpm vitest run src/types/layout/toc.type.test.ts` PASS.
- **의존**: WU-00.

#### WU-02 구분자 특수문자 상수

- **목적**: §4.3 상수 추가.
- **파일**: [MODIFY] `packages/layout-element/src/constants/defaults.ts`
- **변경**: §4.3 코드 그대로 추가. `TOC_SEPARATOR_PRESETS`는 `RIGHT_INDENT_TAB_CHAR`/`NORMAL_TAB_CHAR` 선언(134/157행) **아래**에 둔다(선언 순서 의존 없음).
- **테스트**: `constants/defaults.test.ts`가 있으면 프리셋 길이·문자 단언 추가, 없으면 신규 파일 금지(상수는 컴파일 검증으로 충분 — `toc.type.test.ts`가 소비). `TOC_SEPARATOR_PRESETS`의 `char`가 5종 모두 서로 다름을 단언하는 케이스 1개를 `toc.type.test.ts`에 추가.
- **완료 조건**: `pnpm tsc --noEmit` 0 에러.
- **의존**: WU-00.

### P2. 엔진

#### WU-03 소스 범위(scope) 추상화

- **목적**: 단일 문서 목차 수집을 "소스 범위(1..N 문서)" 계약으로 옮겨 북 확장의 심(§9)을 지금 세운다. **동작은 byte-identical**(리팩터).
- **파일**:
  - [MODIFY] `packages/layout-element/src/engine/toc-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/toc-engine.test.ts`
  - [MODIFY] `apps/pdf-gen/src/document-pdf/extract-post-data.ts` (`collectTocEntries` 호출부 1곳 → `toTocSourceScope` 래핑 — 이 변경은 layout-element dist 재빌드 전엔 tsc 미검증이므로 WU-17에서 확정)
- **변경**:
  ```ts
  export const collectTocEntries = (scope: TocSourceScope, tocStyle: TocStyleDefinition): CollectedTocEntry[] => {
    if (scope.length === 0 || tocStyle.entries.length === 0) return [];
    const mappingByStyle = new Map<string, TocEntryMapping>();
    for (const m of tocStyle.entries) mappingByStyle.set(m.sourceStyleName, m);
    const includeHidden = tocStyle.includeHidden === true;
    const numberedParagraphs = resolveTocNumberedParagraphs(tocStyle);
    const collected: CollectedTocEntry[] = [];
    for (let documentIndex = 0; documentIndex < scope.length; documentIndex++) {
      const source = scope[documentIndex];
      if (source === undefined) continue;
      const doc = source.doc;
      const documentEngine = source.documentEngine;
      const pages = doc.pages ?? [];
      if (pages.length === 0) continue;
      // 기존 페이지/프레임 순회 본문을 그대로 옮기되:
      // 1) `buildStoryByFrameId(doc, ["toc", "index", "endnote"])`로 변경(C-13 — 미주 스토리 제외).
      // 2) push 시 `documentIndex`를 추가하고 `resolveTocEntryText`는 아직 도입하지 않는다(WU-04).
    }
    return sortTocEntriesHierarchically(collected);
  };
  ```
  - `buildTocStoryPayload`·`generateOrUpdateToc`·`isTocOutOfDate` 내부에서 `toTocSourceScope(doc, engine)`로 감싼다(공개 시그니처는 `isTocOutOfDate(doc, inst, engine?)` 유지).
  - `attachTextAnchorsForToc(doc, entries, documentIndex = 0)`에 3번째 인자 추가하고 내부에서 `entry.documentIndex !== documentIndex`인 항목은 **건너뛴다**(아직 항상 0 → 동작 동일). WU-07에서 완성.
- **테스트**(`toc-engine.test.ts` 기존 3건을 시그니처만 갱신 + 신규 2건):
  - `collectTocEntries(toTocSourceScope(doc, engine), style)` 기존 단언 유지.
  - 신규 A: 2-문서 범위(`toTocSourceScope(docA, engineA)` + `toTocSourceScope(docB, engineB)` 합침)에서 각 항목의 `documentIndex`가 0/1로 태깅되고 배열 순서대로 수집됨을 단언.
  - 신규 B(C-13): `role: "endnote"` 스토리의 문단이 목차 매핑 스타일을 써도 목차 항목으로 **수집되지 않음**을 단언.
- **완료 조건**: `pnpm tsc --noEmit` 0 에러 + `pnpm vitest run src/engine/toc-engine.test.ts` PASS + `pnpm verify:engine-dom-free` PASS.
- **의존**: WU-01.

#### WU-04 번호 문단 3분기·Entry Style·정렬 로캘 상수·해시 시드

- **목적**: `resolveTocEntryText`·`resolveEntryStyleName` 도입, 정렬 로캘 상수화, 해시 시드 안정 규칙.
- **파일**: [MODIFY] `packages/layout-element/src/engine/toc-engine.ts` (+ 테스트)
- **변경**:
  ```ts
  export const DEFAULT_TOC_SORT_LANGUAGE = "ko-KR";
  const TOC_SORT_COLLATOR = new Intl.Collator(DEFAULT_TOC_SORT_LANGUAGE);

  const resolveTocEntryText = (plainText: string, paraNum: string, mode: TocNumberedParagraphs): string => {
    if (mode === "includeNumbersOnly") return paraNum.length > 0 ? paraNum : plainText;
    if (mode === "excludeNumbers") return plainText;
    return paraNum.length > 0 ? `${paraNum} ${plainText}` : plainText;
  };
  ```
  - `collectFromSource`에서 `const text = resolveTocEntryText(plain, markers[bIdx] ?? "", numberedParagraphs);`(기존 `includeListNumbering` 분기 제거).
  - `buildTocStoryPayload`에서 항목 문단 스타일을 `resolveTocEntryStyle(entry.mapping)`로 결정: `named → styleName`, `sameAsSource → entry.mapping.sourceStyleName`, `undefined → 미지정`.
  - 정렬 collator를 `TOC_SORT_COLLATOR`로 교체.
  - **해시 시드 안정 규칙**: 기존 시드 키·값을 그대로 두고, 비기본값일 때만 새 키를 추가한다(기존 인스턴스의 `sourceHash`가 업그레이드 후에도 변하지 않게 — §4.1 참조). 정확히:
    ```ts
    const hashSeed = JSON.stringify({
      title: tocStyle.title,
      titleStyleName: tocStyle.titleStyleName,
      includeHidden: tocStyle.includeHidden === true,
      includeListNumbering: numberedParagraphs !== "excludeNumbers",
      entries: entries.map((e) => {
        const entryStyle = resolveTocEntryStyle(e.mapping);
        return {
          text: e.text,
          pageNumber: e.pageNumber,
          level: e.level,
          pos: e.mapping.pageNumberPosition ?? "after",
          between: e.mapping.betweenEntryAndNumber ?? NORMAL_TAB_CHAR,
          entryStyle: entryStyle?.type === "named" ? entryStyle.styleName : undefined,
          pageNumStyle: e.mapping.pageNumberStyleName,
          betweenStyle: e.mapping.betweenStyleName,
          sortAlpha: e.mapping.sortAlphabetically === true,
          ...(entryStyle?.type === "sameAsSource" && { sameStyle: true }),
        };
      }),
      ...(numberedParagraphs === "includeNumbersOnly" && { numbersOnly: true }),
      ...(tocStyle.runIn === true && { runIn: true }),
    });
    ```
    (`JSON.stringify`는 `undefined` 속성을 생략하므로 `entryStyle: undefined`는 누락 → 레거시와 동일.)
- **테스트**:
  1. `includeNumbersOnly`: 번호 있는 문단 → 항목 텍스트 = 번호만; 번호 없는 문단 → 전체 텍스트.
  2. `excludeNumbers`: 번호 있는 문단 → 텍스트만.
  3. `sameAsSource`: 생성 `paragraphs[i].styleName`이 `sourceStyleName`과 같음.
  4. **해시 안정**: WU-03 전후(레거시 스타일)에 대해 `sourceHash`가 동일함을 단언(기존 fixture 재사용).
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/engine/toc-engine.test.ts` PASS.
- **의존**: WU-03.

#### WU-05 Run-in + 항목 텍스트 구간

- **목적**: Run-in 한 문단 이어쓰기 + `entryTextRanges` 산출.
- **파일**: [MODIFY] `packages/layout-element/src/engine/toc-engine.ts` (+ 테스트)
- **변경**: `buildTocStoryPayload`를 아래 최종형으로 대체한다(제목·구분자·번호 런 로직은 기존 유지, 조립 제어만 교체).
  ```ts
  const RUN_IN_ENTRY_SEPARATOR = "; ";

  export const buildTocStoryPayload = (scope: TocSourceScope, tocStyle: TocStyleDefinition): BuiltTocPayload => {
    const entries = collectTocEntries(scope, tocStyle);
    const content: (string | TextInlineData)[] = [];
    const paragraphs: ParagraphBlockStyle[] = [];
    const entryTextRanges: { start: number; end: number }[] = [];
    let cursor = 0;

    const push = (item: string | TextInlineData): void => {
      content.push(item);
      cursor += typeof item === "string" ? item.length : item.content.length;
    };

    const resolveEntryStyleName = (entry: CollectedTocEntry): string | undefined => {
      const entryStyle = resolveTocEntryStyle(entry.mapping);
      if (entryStyle === undefined) return undefined;
      return entryStyle.type === "sameAsSource" ? entry.mapping.sourceStyleName : entryStyle.styleName;
    };

    if (tocStyle.title.length > 0) {
      push(tocStyle.title);
      paragraphs.push({ ...(tocStyle.titleStyleName !== undefined && { styleName: tocStyle.titleStyleName }) });
    }

    const emitEntry = (entry: CollectedTocEntry): void => {
      const pos = entry.mapping.pageNumberPosition ?? "after";
      const between = entry.mapping.betweenEntryAndNumber ?? NORMAL_TAB_CHAR;
      const betweenRun: TextInlineData | string | null =
        between.length > 0
          ? entry.mapping.betweenStyleName !== undefined
            ? { content: between, characterStyleName: entry.mapping.betweenStyleName }
            : between
          : null;
      const numRun: TextInlineData | string =
        entry.mapping.pageNumberStyleName !== undefined
          ? { content: entry.pageNumber, characterStyleName: entry.mapping.pageNumberStyleName }
          : entry.pageNumber;
      const emitText = (): void => {
        const start = cursor;
        push(entry.text);
        entryTextRanges.push({ start, end: cursor });
      };
      if (pos === "after") {
        emitText();
        if (betweenRun !== null) push(betweenRun);
        push(numRun);
      } else if (pos === "before") {
        push(numRun);
        if (betweenRun !== null) push(betweenRun);
        emitText();
      } else {
        emitText();
      }
    };

    if (tocStyle.runIn === true) {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (entry === undefined) continue;
        if (i > 0) push(RUN_IN_ENTRY_SEPARATOR);
        emitEntry(entry);
      }
      const first = entries[0];
      if (first !== undefined) {
        const styleName = resolveEntryStyleName(first);
        paragraphs.push({ ...(styleName !== undefined && { styleName }) });
      }
    } else {
      for (const entry of entries) {
        if (entry === undefined) continue;
        if (content.length > 0) push("\n");
        emitEntry(entry);
        const styleName = resolveEntryStyleName(entry);
        paragraphs.push({ ...(styleName !== undefined && { styleName }) });
      }
    }

    return { entries, content, paragraphs, entryTextRanges, sourceHash: fnv1aHex(hashSeed /* WU-04 규칙 */) };
  };
  ```
- **테스트**:
  1. Run-in: 항목 3개 → content가 단일 문단(중간 `\n` 없음), 항목 사이 `"; "`, `paragraphs.length === 2`(제목+한 문단), 첫 항목 스타일 적용.
  2. `entryTextRanges.length === entries.length`, 각 `[start,end)`가 `content` 평문화에서 `entries[i].text`와 정확히 일치(`pos: before` 포함).
  3. `pos: none`·`after`·`before` 각각의 range가 번호/구분자를 제외한 항목 텍스트만 가리킴.
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/engine/toc-engine.test.ts` PASS.
- **의존**: WU-04.

#### WU-06 인스턴스 재생성 경로 통합 + 항목 스냅샷 기록 + `refreshTocInstances`

- **목적**: C-1(중복 생성) 해소 + C-2(스타일 삭제 시 북마크 유실) 해소 + 갱신을 인스턴스 단위로 전환.
- **파일**: [MODIFY] `packages/layout-element/src/engine/toc-engine.ts` (+ 테스트)
- **변경**:
  ```ts
  const createTocInstance = (base: TocInstanceData, payload: BuiltTocPayload, storyId: string, bookmarks: boolean): TocInstanceData => {
    const generatedEntries: TocGeneratedEntry[] = [];
    for (let i = 0; i < payload.entries.length; i++) {
      const entry = payload.entries[i];
      const range = payload.entryTextRanges[i];
      if (entry === undefined || range === undefined) continue;
      generatedEntries.push({ text: entry.text, level: entry.level, pageIndex: entry.pageIndex, textRange: { start: range.start, end: range.end } });
    }
    return { id: base.id, tocStyleId: base.tocStyleId, storyId, sourceHash: payload.sourceHash, ...(generatedEntries.length > 0 && { generatedEntries }), ...(bookmarks === false && { bookmarks: false }) };
  };

  /** 기존 인스턴스 하나를 현재 문서 상태로 재생성(스타일 `replaceExisting`와 무관). 스토리 소실 시 같은 id로 재생성. */
  const regenerateTocInstance = (
    doc: DocumentData, instance: TocInstanceData, documentEngine?: DocumentEngine,
  ): { doc: DocumentData; tocInstance: TocInstanceData; createdStory?: StoryData } | null => {
    const tocStyle = doc.tocStyles?.find((s) => s.id === instance.tocStyleId);
    if (!tocStyle) return null;
    let workingDoc = doc;
    const payload = buildTocStoryPayload(toTocSourceScope(workingDoc, documentEngine), tocStyle);
    if (tocStyle.createTextAnchors === true) {
      workingDoc = attachTextAnchorsForToc(workingDoc, payload.entries, 0).doc;
    }
    const tocInstance = createTocInstance(instance, payload, instance.storyId, tocStyle.createPdfBookmarks !== false);
    const nextInstances = (workingDoc.tocInstances ?? []).map((inst) => (inst.id === instance.id ? tocInstance : inst));
    const storyExists = (workingDoc.stories ?? []).some((s) => s.id === instance.storyId);
    if (storyExists) {
      const nextStories = (workingDoc.stories ?? []).map((s) =>
        s.id === instance.storyId ? { ...s, role: "toc" as const, content: payload.content, paragraphs: payload.paragraphs } : s);
      return { doc: { ...workingDoc, stories: nextStories, tocInstances: nextInstances }, tocInstance };
    }
    const createdStory: StoryData = { id: instance.storyId, role: "toc", textFrameIds: [], content: payload.content, paragraphs: payload.paragraphs };
    return { doc: { ...workingDoc, stories: [...(workingDoc.stories ?? []), createdStory], tocInstances: nextInstances }, tocInstance, createdStory };
  };

  export const generateOrUpdateToc = (doc, tocStyleId, targetStoryOrFrameId?, documentEngine?) => {
    const tocStyle = doc.tocStyles?.find((s) => s.id === tocStyleId);
    if (!tocStyle) return null;
    const existingInstance = tocStyle.replaceExisting !== false ? doc.tocInstances?.find((i) => i.tocStyleId === tocStyleId) : undefined;
    if (existingInstance !== undefined) return regenerateTocInstance(doc, existingInstance, documentEngine);
    // 신규 생성(기존 코드 그대로) — 단 createTocInstance로 인스턴스 생성 + 스냅샷 기록
  };

  /** 인스턴스 목록을 현재 문서 상태로 제자리 재생성한다(스타일 존재 시). */
  export const refreshTocInstances = (doc: DocumentData, instanceIds: readonly string[], documentEngine?: DocumentEngine): { doc: DocumentData; refreshedCount: number } | null => {
    const targets = (doc.tocInstances ?? []).filter((inst) => instanceIds.includes(inst.id));
    if (targets.length === 0) return null;
    let working = doc;
    let refreshedCount = 0;
    for (const inst of targets) {
      const res = regenerateTocInstance(working, inst, documentEngine);
      if (res === null) continue;
      working = res.doc;
      refreshedCount++;
    }
    return refreshedCount > 0 ? { doc: working, refreshedCount } : null;
  };
  ```
  - 신규 생성 경로의 `tocInstance`도 `createTocInstance({ id, tocStyleId, storyId, sourceHash }, payload, storyId, tocStyle.createPdfBookmarks !== false)`로 생성(스냅샷·`bookmarks` 기록). 기존 "스토리 소실 시 재생성" 테스트의 `createdStory.id === original.id` 계약이 유지되도록, 신규 생성 시 `instanceId`/`storyId` 결정 로직은 기존과 동일하게 유지.
- **테스트**:
  1. `generateOrUpdateToc` 후 `tocInstance.generatedEntries`가 `payload.entries`와 1:1(text/level/pageIndex/textRange 일치).
  2. `refreshTocInstances(doc, [id])`: `replaceExisting === false` 스타일이라도 인스턴스를 제자리 갱신(스토리 수 증가 없음) — C-1 회귀.
  3. 스타일 삭제 후 `regenerateTocInstance`가 `null`(갱신 불가)이고 기존 스토리·`generatedEntries`·`bookmarks`는 유지 — C-2 회귀.
  4. 스토리 소실 재생성(기존 테스트) 유지.
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/engine/toc-engine.test.ts` PASS.
- **의존**: WU-05.

#### WU-07 텍스트 앵커 문서 식별 필터

- **목적**: 북에서 앵커가 각 소스 문서에 분산 삽입될 수 있게 `attachTextAnchorsForToc`를 문서 식별 단위로 완성(현재는 항상 0이라 동작 동일).
- **파일**: [MODIFY] `packages/layout-element/src/engine/toc-engine.ts`
- **변경**: `attachTextAnchorsForToc(doc, entries, documentIndex = 0)` 내부에서 `if (entry.documentIndex !== documentIndex) continue;`를 `updatedEntries` 매핑 직전에 추가(현재 WU-03에서 추가한 필터와 일치시킨다).
- **테스트**: 단일 문서(`documentIndex: 0`)에서 기존 앵커 개수 단언 유지(변경 없음 회귀). 2-문서 범위에서 documentIndex 1 항목은 이 호출에서 앵커가 생성되지 않음을 단언(엔진 함수 단위).
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/engine/toc-engine.test.ts` PASS.
- **의존**: WU-03.

#### WU-08 링크 rect 수집 + cross-ref-engine 공용 헬퍼 export

- **목적**: 목차 항목 하이퍼링크 rect를 엔진 단일 소스로 산출. 기존 `collectRangeHits` 재사용.
- **파일**:
  - [MODIFY] `packages/layout-element/src/engine/cross-ref-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/toc-engine.ts`
- **변경**:
  - `cross-ref-engine.ts`: 내부 `TokenRangeHit` 타입과 `collectRangeHits`를 **export**로 전환(주석 갱신: "목차·상호 참조 링크 rect 공용"). `collectCrossReferenceLinkRects`의 페이지별 rect 그룹핑 루프(현행 955~971)를 공용 함수로 추출:
    ```ts
    export const collectHitRectGroups = (
      hits: readonly TokenRangeHit[],
    ): Map<number, { absLeft: number; absTop: number; absWidth: number; absHeight: number }[]> => {
      const rectsByPage = new Map<number, { absLeft: number; absTop: number; absWidth: number; absHeight: number }[]>();
      for (const hit of hits) {
        const hitRects = hit.fe.getSelectionRects(hit.localStart, hit.localEnd).map((r) => ({ absLeft: r.left, absTop: r.top, absWidth: r.width, absHeight: r.height }));
        if (hitRects.length === 0) continue;
        const existing = rectsByPage.get(hit.pageIndex);
        if (existing === undefined) rectsByPage.set(hit.pageIndex, hitRects);
        else existing.push(...hitRects);
      }
      return rectsByPage;
    };
    ```
    `collectCrossReferenceLinkRects`가 이를 사용하도록 리팩터(동작 동일 — 기존 `footnote-pdf.test.ts` `/Link` e2e로 회귀 고정).
  - `toc-engine.ts`:
    ```ts
    export type TocEntryLinkRect = {
      sourcePageIndex: number;
      rects: { absLeft: number; absTop: number; absWidth: number; absHeight: number }[];
      targetPageIndex: number;
    };

    export const collectTocEntryLinkRects = (doc: DocumentData, documentEngine: DocumentEngine): TocEntryLinkRect[] => {
      const out: TocEntryLinkRect[] = [];
      for (const inst of doc.tocInstances ?? []) {
        if (!isTocPdfInteractive(doc, inst)) continue;
        const generatedEntries = inst.generatedEntries;
        if (generatedEntries === undefined || generatedEntries.length === 0) continue;
        const story = (doc.stories ?? []).find((s) => s.id === inst.storyId);
        if (story === undefined) continue;
        for (const ge of generatedEntries) {
          const hits = collectRangeHits(doc, documentEngine, story.id, undefined, ge.textRange.start, ge.textRange.end);
          for (const [sourcePageIndex, rects] of collectHitRectGroups(hits)) {
            out.push({ sourcePageIndex, rects, targetPageIndex: ge.pageIndex });
          }
        }
      }
      return out;
    };
    ```
- **테스트**(`toc-engine.test.ts`): 2-프레임 스토리 목차에서 `collectTocEntryLinkRects`가 항목별 `sourcePageIndex`(목차 프레임 페이지)와 `targetPageIndex`(원본 문단 페이지)를 반환하고, `rects`가 비어 있지 않음을 단언. 범위가 목차 스토리 content 좌표계와 일치함(첫 항목 range가 제목·구분자를 제외한 위치)을 `entryTextRanges`와 함께 단언.
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/engine/toc-engine.test.ts src/engine/cross-ref-engine.test.ts` PASS.
- **의존**: WU-06.

#### WU-09 배치·조회 헬퍼

- **목적**: Place Gun 배치 판정·포커스 기반 갱신 대상 조회·PDF 북마크 노드 조회를 엔진 단일 소스로.
- **파일**: [MODIFY] `packages/layout-element/src/engine/toc-engine.ts`
- **변경**: §4.2의 `needsTocPlacement`·`findTocInstanceForFrame`을 추가하고, 아래 `resolveTocOutlineNodes`를 추가한다.
  ```ts
  /** PDF 북마크 노드(스냅샷 우선, 레거시 폴백) — pdf-gen이 레벨 트리를 만들기 전 단일 소스. */
  export const resolveTocOutlineNodes = (
    doc: DocumentData, instance: TocInstanceData, documentEngine?: DocumentEngine,
  ): { title: string; level: number; pageIndex: number }[] => {
    if (!isTocPdfInteractive(doc, instance)) return [];
    if (instance.generatedEntries !== undefined) {
      return instance.generatedEntries.map((g) => ({ title: g.text, level: g.level, pageIndex: g.pageIndex }));
    }
    const style = doc.tocStyles?.find((s) => s.id === instance.tocStyleId);
    if (style === undefined) return [];
    return collectTocEntries(toTocSourceScope(doc, documentEngine), style).map((e) => ({ title: e.text, level: e.level, pageIndex: e.pageIndex }));
  };
  ```
- **테스트**:
  1. `needsTocPlacement`: 스타일 없음 → false; `replaceExisting === false` → true; 배치된 인스턴스 존재 → false; 인스턴스 없음 → true.
  2. `findTocInstanceForFrame`: 목차 스토리 프레임 id → 인스턴스; 본문 프레임 id → undefined; undefined → undefined.
  3. `resolveTocOutlineNodes`: 스냅샷 있음 → 스냅샷 그대로; 스냅샷 없음 + 스타일 `createPdfBookmarks: true` → 재수집 폴백; 스냅샷 + `bookmarks: false` → 빈 배열.
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/engine/toc-engine.test.ts` PASS.
- **의존**: WU-06.

#### WU-10 엔진 문서 동기화

- **목적**: 엔진 계약을 문서에 기록.
- **파일**:
  - [MODIFY] `packages/layout-element/docs/ENGINE.md` §29에 "§29.x 자동 목차(TOC)" 블록 추가(스냅샷 단일 소스·scope·번호 문단 3분기·Run-in·링크 rect·`isTocPdfInteractive`).
  - [MODIFY] `packages/layout-element/docs/API.md` "Long Document API (EditManager)" 표: `generateToc(tocStyleId, targetFrameId?, options?)`(Place Gun 배치 포함)·`saveTocStyleAndGenerateToc`·`updateToc`(인스턴스 단위) 갱신.
- **변경**: 코드 없음(문서).
- **완료 조건**: 문서 반영 확인.
- **의존**: WU-09.

#### WU-11 엔진 게이트

- **목적**: P2 전 엔진 검증.
- **검증**: `packages/layout-element`에서 `pnpm tsc --noEmit` 0 에러, `pnpm vitest run` 전체 PASS, `pnpm verify:engine`·`pnpm verify:engine-dom-free` PASS, `src/engine/long-doc-byte-identity.test.ts` PASS(목차 미사용 문서 byte-identity 유지).
- **완료 조건**: 위 5개 명령 0 실패.
- **의존**: WU-01~WU-10.

### P3. 편집 명령·Place Gun

#### WU-12 Place Gun 타입 확장

- **목적**: `story` 콘텐츠 타입.
- **파일**: [MODIFY] `packages/layout-element/src/types/edit/place-gun.type.ts`
- **변경**:
  ```ts
  export type PlaceGunContentType = "text" | "image" | "element" | "style" | "story";
  export type PlaceGunSubType = "article" | "image" | "ad" | "element" | "style" | "toc";

  /** 파생 스토리(목차) Place Gun 배치 콘텐츠. 배치 커밋 시점에 목차를 (재)생성한다. */
  export type StoryPlaceContent = {
    role: "toc";
    tocStyleId: string;
  };
  ```
  - `PlaceGunItem.content` 유니언에 `StoryPlaceContent` 추가.
  - `PlaceGunPlaceMode`에 `"story" | "story-bind"` 추가.
  - `PlaceGunContentPlan`에 추가:
    ```ts
    | { ok: true; kind: "story"; mode: "story"; container: LayoutPageElement }
    | { ok: true; kind: "story"; mode: "story-bind"; frame: LayoutFrameElement; textFrame: LayoutTextFrameElement }
    ```
  - `PlaceGunPlaceResult.kind`에 `"story"` 추가.
- **완료 조건**: `pnpm tsc --noEmit` 0 에러(소비 파일은 WU-13에서 정합).
- **의존**: WU-00.

#### WU-13 PlaceGunController story 계획·배치

- **목적**: `story` 항목의 plan/place + 페이지 클릭·프레임 클릭 배선.
- **파일**: [MODIFY] `packages/layout-element/src/edit/place-gun-controller.ts`
- **변경**:
  - `_validateContent`: `contentType === "story"` → `content.role === "toc" && typeof content.tocStyleId === "string" && content.tocStyleId.length > 0` 검증.
  - `planItem` switch에 `case "story": return this._planStory(target, ignoreProjectedLock);`.
  - `_planStory(target, ignoreProjectedLock)`:
    - `target instanceof LayoutPageElement` → `{ ok: true, kind: "story", mode: "story", container: target }`.
    - `target instanceof LayoutFrameElement` → `_frameAvailabilityError` 확인 → `_findTextFrameInFrame(target)` 존재 → 빈 판정(`data.content`를 `splitInlineContentIntoBlocks`+`extractPlainParagraphText`로 평문화해 trim 비어 있음) + 스토리 미할당(`manager.getStories().some(s => s.textFrameIds?.includes(textFrame.id)) === false`) → `{ ok: true, kind: "story", mode: "story-bind", frame: target, textFrame }`, 아니면 `unsupported-target`.
  - `placeItem`의 `kind` 계산에 `contentType === "story" ? "story"` 추가, `plan.kind === "story"` 분기에서 `this._manager._placeTocStory(plan, item.content as StoryPlaceContent)` 호출 후 `{ placed: true, kind: "story", subType, mode: plan.mode, sourceId, affectedFrameIds: [], createdFrameIds, missingRoles: [] }` 반환.
  - `handleDocumentMouseDown`: `nextItem.contentType === "story"`이면 element와 동일 경로 — `_screenToContainerMm(event.clientX, event.clientY, doc)`로 점 좌표를 구해 `placeItem(doc, item, { pointMm })` 호출 후 소비·`_dispatchLayoutAddForCreated`.
  - `placeItem` 시그니처에 선택 인자 `options?: { pointMm?: { x: number; y: number } }` 추가(headless 호출은 미전달 → 기본 rect 사용).
  - `handleFrameMouseDown`: `targetFrame.lock` 가드에 `nextItem.contentType === "story"`를 `'element'`와 동일하게 취급(마스터 프레임 바인딩 금지).
  - **참조 구현** — `_screenToContainerMm`(현행 1273)와 `_findTextFrameInFrame`(1057)·`_frameAvailabilityError`(232) 재사용. `getStories()`는 EditManager(3003)의 기존 메서드.
- **완료 조건**: `pnpm tsc --noEmit` 0 에러. DOM 경로는 `pnpm vitest run`(기존 place-gun 테스트가 있으면 회귀 확인).
- **의존**: WU-12.

#### WU-14 EditManager 목차 명령

- **목적**: 배치 옵션·원자 upsert+generate·인스턴스 단위 갱신·Place Gun 스토리 배치.
- **파일**: [MODIFY] `packages/layout-element/src/edit/edit-manager.ts`
- **변경**:
  ```ts
  generateToc(tocStyleId: string, targetFrameId?: string, options?: TocGenerateOptions): TocInstanceData | null {
    const placement = options?.placement ?? "auto";
    const host = this._resolveLockupCommitHost();
    if (placement === "place-gun" && targetFrameId === undefined && host) {
      const current = this._readFullDocument(host);
      if (current !== null && current !== undefined && needsTocPlacement(current, tocStyleId) && !this.placeGunItems.some((i) => i.contentType === "story" && (i.content as StoryPlaceContent).tocStyleId === tocStyleId)) {
        const style = current.tocStyles?.find((s) => s.id === tocStyleId);
        this.loadPlaceGun([{ contentType: "story", subType: "toc", title: `목차: ${style?.name ?? tocStyleId}`, sourceId: tocStyleId, content: { role: "toc", tocStyleId } }]);
        return null;
      }
    }
    // 기존 커밋 로직 유지
  }

  saveTocStyleAndGenerateToc(tocStyle: TocStyleDefinition, targetFrameId?: string, options?: TocGenerateOptions): TocInstanceData | null {
    let createdOrUpdated: TocInstanceData | null = null;
    const committed = this._commitDocumentMutation((doc) => {
      const canonical = canonicalizeTocStyle(tocStyle);
      const docWithStyle: DocumentData = { ...doc, tocStyles: upsertTocStylePure(doc.tocStyles ?? [], canonical) };
      const host = this._resolveLockupCommitHost();
      const res = generateOrUpdateToc(docWithStyle, canonical.id, targetFrameId, host?.engine ?? undefined);
      if (res === null) return null;
      createdOrUpdated = res.tocInstance;
      if (res.createdStory !== undefined && (res.createdStory.textFrameIds?.length ?? 0) === 0) {
        return this._ensureStoryHasTextFrame(res.doc, res.createdStory.id, "first", "toc");
      }
      return res.doc;
    });
    return committed ? createdOrUpdated : null;
  }

  updateToc(tocStyleId?: string): boolean {
    return this._commitDocumentMutation((doc) => {
      const host = this._resolveLockupCommitHost();
      const ids = (doc.tocInstances ?? []).filter((i) => tocStyleId === undefined || i.tocStyleId === tocStyleId).map((i) => i.id);
      const res = refreshTocInstances(doc, ids, host?.engine ?? undefined);
      if (res === null) return null;
      let next = res.doc;
      for (const inst of res.doc.tocInstances ?? []) {
        const story = next.stories?.find((s) => s.id === inst.storyId);
        if (story !== undefined && (story.textFrameIds?.length ?? 0) === 0) {
          next = this._ensureStoryHasTextFrame(next, inst.storyId, "first", "toc");
        }
      }
      return next;
    });
  }

  /** Place Gun `story` 항목 배치: 1 커밋 = 1 Undo. */
  private _placeTocStory(plan: { mode: "story" | "story-bind"; container?: LayoutPageElement; frame?: LayoutFrameElement; textFrame?: LayoutTextFrameElement; pointMm?: { x: number; y: number } }, content: StoryPlaceContent): string[] {
    const created: string[] = [];
    const committed = this._commitDocumentMutation((doc) => {
      const host = this._resolveLockupCommitHost();
      let working = doc;
      let targetFrameId: string | undefined;
      if (plan.mode === "story-bind") {
        targetFrameId = plan.textFrame?.id;
      } else if (!needsTocPlacement(working, content.tocStyleId)) {
        // 이미 배치됨(다른 항목이 먼저 배치) → 새 프레임 생성 없이 갱신만
        targetFrameId = undefined;
      } else {
        const container = plan.mode === "story" ? plan.container : undefined;
        if (container === undefined) return null;
        const containerId = container.id;
        const rect = this._resolveTocStoryRect(container, plan.pointMm);
        const tfId = `tf-toc-${genUUID()}`;
        const frameId = `f-toc-${genUUID()}`;
        const newFrame: FrameData = { id: frameId, type: "frame", position: "absolute", left: rect.left, top: rect.top, width: rect.width, height: rect.height, children: { type: "text-frame", id: tfId, content: "" } };
        working = { ...working, pages: (working.pages ?? []).map((p) => p.id === containerId ? { ...p, children: [...(p.children ?? []), newFrame] } : p) };
        targetFrameId = tfId;
        created.push(frameId);
      }
      const res = generateOrUpdateToc(working, content.tocStyleId, targetFrameId, host?.engine ?? undefined);
      return res === null ? null : res.doc;
    });
    return committed ? created : [];
  }
  ```
  - `_resolveTocStoryRect(page, pointMm?)`: 클릭 점 → `left = pointMm.x`, `top = pointMm.y`, `width = max(AUTO_STORY_FRAME_MIN_SIZE_MM, page.width - left - (page.paddingRight ?? AUTO_STORY_FRAME_FALLBACK_PADDING_MM))`, `height = max(AUTO_STORY_FRAME_MIN_SIZE_MM, page.height - top - (page.paddingBottom ?? AUTO_STORY_FRAME_FALLBACK_PADDING_MM))`; 클램프(`left/top` ≥ 0, 좌표가 여백 밖이면 최소 크기·페이지 내로 클램프). `AUTO_STORY_FRAME_*` 상수는 현행 111~112 재사용.
  - `_ensureStoryHasTextFrame`의 프레임 생성부를 모듈 레벨 순수 함수 `buildAutoStoryFrame(page, framePrefix, tfId, frameId)`로 추출해 `_placeTocStory`의 자동 rect와 단일 소스화(prefix "toc").
  - `upsertTocStyle`은 `canonicalizeTocStyle(style)` 경유로 변경(기본값 omit). `upsertTocStylePure(existing, style)`는 engine `toc-engine.ts`에 추가한 순수 함수(아래)를 사용.
  ```ts
  // toc-engine.ts
  export const upsertTocStylePure = (existing: TocStyleDefinition[], style: TocStyleDefinition): TocStyleDefinition[] => {
    const idx = existing.findIndex((s) => s.id === style.id);
    return idx >= 0 ? existing.map((s, i) => (i === idx ? style : s)) : [...existing, style];
  };
  export const canonicalizeTocStyle = (style: TocStyleDefinition): TocStyleDefinition => { /* 기본값 omit + 레거시 필드 제거(§4.1 규칙) */ };
  ```
- **테스트**(`src/edit/long-doc-edit-commands.test.ts` 확장):
  1. `updateToc(tocStyleId)`가 `replaceExisting === false` 스타일의 기존 인스턴스를 제자리 갱신(스토리·인스턴스 수 불변) — C-1.
  2. `saveTocStyleAndGenerateToc`가 upsert + generate를 1 Undo 스냅샷으로 수행(undo 1회로 스타일·스토리·인스턴스 복원).
  3. `generateToc(styleId, undefined, { placement: "place-gun" })`이 배치 대기 시 `null` + `placeGunItems[0].contentType === "story"`; 이미 배치된 인스턴스가 있으면 커밋 경로(비배치 보류 안 함).
- **완료 조건**: `pnpm tsc --noEmit` 0 에러 + `pnpm vitest run src/edit/long-doc-edit-commands.test.ts` PASS.
- **의존**: WU-09, WU-13.

#### WU-15 편집 계층 문서 동기화

- **파일**: [MODIFY] `packages/layout-element/docs/EDITING_PLACE_GUN.md`(§3 타입 표 + §9.2 target×contentType 표에 `story` 행) · [MODIFY] `docs/API.md`(Place Gun 헤드리스 표).
- **완료 조건**: 문서 반영.
- **의존**: WU-14.

#### WU-16 dist 빌드 (승인)

- **목적**: P1~P3의 공개 API를 dist에 반영.
- **검증**: `packages/layout-element` `pnpm build`(승인 필요) + `node scripts/check-dist-stamp.mjs` 통과. 이후 다운스트림 tsc가 dist 기반으로 유효해진다.
- **완료 조건**: 빌드 성공 + 스탬프 확인.
- **의존**: WU-11, WU-14.

### P4. pdf-gen (dist 재빌드 후)

#### WU-17 스냅샷 기반 아웃라인 + 목차 링크 어노테이션

- **목적**: G6 해소 + 단일 매퍼.
- **파일**: [MODIFY] `apps/pdf-gen/src/document-pdf/extract-post-data.ts`
- **변경**:
  ```ts
  const linkRectsToAnnotations = (groups: readonly { sourcePageIndex: number; rects: { absLeft: number; absTop: number; absWidth: number; absHeight: number }[]; targetPageIndex: number }[]): PdfLinkAnnotationSpec[] => {
    const links: PdfLinkAnnotationSpec[] = [];
    for (const g of groups) {
      for (const rect of g.rects) {
        links.push({ sourcePageIndex: g.sourcePageIndex, rectMm: { x: rect.absLeft, y: rect.absTop, width: rect.absWidth, height: rect.absHeight }, targetPageIndex: g.targetPageIndex });
      }
    }
    return links;
  };
  ```
  - `extractCrossRefLinkAnnotations` → `linkRectsToAnnotations(collectCrossReferenceLinkRects(doc, docEngine))`로 단순화.
  - `extractTocPdfOutlines(doc, docEngine)`: `resolveTocOutlineNodes`(WU-09) 기반으로 변경 — 단일 소스:
    ```ts
    const extractTocPdfOutlines = (doc: DocumentData, docEngine: DocumentEngine): PdfOutlineNodeSpec[] => {
      const outlines: PdfOutlineNodeSpec[] = [];
      for (const inst of doc.tocInstances ?? []) {
        const nodes = resolveTocOutlineNodes(doc, inst, docEngine);
        if (nodes.length === 0) continue;
        // 기존 레벨 스택 계층 로직 그대로: nodes(순서 유지)를 { title, pageIndex } 트리로
      }
      return outlines;
    };
    ```
  - 신규 `extractTocLinkAnnotations(doc, docEngine) = linkRectsToAnnotations(collectTocEntryLinkRects(doc, docEngine))`.
  - `extractPostData` 본문(460~461): `linkAnnotations = [...extractCrossRefLinkAnnotations(...), ...extractTocLinkAnnotations(doc, docEngine)]`로 합침. `outlines = extractTocPdfOutlines(doc, docEngine)` 유지.
- **테스트**: 신규 `apps/pdf-gen/src/document-pdf/toc-pdf.test.ts`(WU-18)로 고정.
- **완료 조건**: `pnpm tsc --noEmit` 0 에러 + WU-18 PASS.
- **의존**: WU-16.

#### WU-18 `toc-pdf.test.ts`

- **목적**: PDF 북마크·링크 end-to-end를 정확 값으로 고정.
- **파일**: [NEW] `apps/pdf-gen/src/document-pdf/toc-pdf.test.ts`
- **변경**: `footnote-pdf.test.ts`의 "extracts and renders PDF /Link /GoTo annotations and /Outlines bookmarks end-to-end"(81) 패턴을 따르되, 목차 전용 fixture(제목 H1/H2 2수준, `createPdfBookmarks: true`, 우측 들여쓰기 탭 구분자)로:
  1. `extractPostData` 후 `outlines`가 레벨 계층(1수준 부모 + 2수준 자식)으로 정확한 제목·`pageIndex`를 가짐.
  2. `linkAnnotations`가 항목별로 존재하고, `sourcePageIndex`(목차 페이지)·`targetPageIndex`(원본 제목 페이지)가 정확.
  3. `renderPdf` 후 PDF 카탈로그 `/Outlines`의 `Count`/자식 `Parent`가 계층과 일치, 목차 페이지 `/Annots`에 `/Link /GoTo` 존재.
  4. 스냅샷 없는 레거시 인스턴스도 `outlines`가 폴백 수집으로 산출됨.
   5. 생성 시 `createPdfBookmarks: false` → 인스턴스 `bookmarks: false`가 기록되어 `outlines`·`linkAnnotations` 모두 없음.
- **완료 조건**: `apps/pdf-gen` `pnpm tsc --noEmit` + `pnpm vitest run src/document-pdf/toc-pdf.test.ts` PASS.
- **의존**: WU-17.

### P5. dto (독립 — dist 불필요)

#### WU-19 `toc.setStyle` 스키마·툴 카탈로그

- **목적**: 신규 필드를 에이전트 op 계약에 반영.
- **파일**:
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts`
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.test.ts`
  - [MODIFY] `packages/dto/src/agent/tool-catalog.ts`
- **변경**:
  ```ts
  export const TocEntryStyleSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("sameAsSource") }),
    z.object({ type: z.literal("named"), styleName: z.string().min(1) }),
  ]);
  export const TocNumberedParagraphsSchema = z.enum(["includeFullParagraph", "includeNumbersOnly", "excludeNumbers"]);
  ```
  - `TocSetStyleOpSchema.entries` 항목: `entryStyleName` 제거, `entryStyle: TocEntryStyleSchema.optional()` 추가. 스타일 레벨: `includeListNumbering` 제거, `numberedParagraphs: TocNumberedParagraphsSchema.optional()`, `runIn: z.boolean().optional()`, `includeBookDocuments: z.boolean().optional()` 추가.
  - `tool-catalog.ts`의 `layout.toc.setStyle` description 갱신(새 필드 언급). `EDITOR_TOOL_SPECS` 개수는 **62 유지**(신규 op 없음 — `tool-catalog.test.ts` 13행 카운트 변경 없음).
- **테스트**: `layout-op.schema.test.ts`에 `toc.setStyle` 신규 필드 parse 성공 + `level: 0`/`level: 10` 실패 + `entryStyle` 미지정 허용.
- **완료 조건**: `packages/dto` `pnpm tsc --noEmit` 0 에러 + `pnpm vitest run` PASS.
- **의존**: WU-00.

### P6. layout-editor (dist 재빌드 후)

#### WU-20 특수문자 코덱

- **목적**: InDesign 메타문자(`^t`·`^y`·`^m`·`^n`·`^s`) ↔ 문자 코덱을 단일 소스로.
- **파일**: [MODIFY] `packages/layout-editor/src/lib/separator-encoding.ts`
- **변경**: 기존 `encodeSep`/`decodeSep`(각주/미주용 `\\t`)은 **동작 불변 유지**. 신규 export 추가:
  ```ts
  import { TOC_SEPARATOR_PRESETS } from "layout-element/react";

  const CODE_BY_CHAR = new Map<string, string>(TOC_SEPARATOR_PRESETS.map((p) => [p.char, p.inDesignCode]));
  const CHAR_BY_CODE = new Map<string, string>(TOC_SEPARATOR_PRESETS.map((p) => [p.inDesignCode, p.char]));

  export const encodeTocSeparator = (s: string): string =>
    s.replace(/[\uE000\t\u2003\u2002\u00A0]/g, (ch) => CODE_BY_CHAR.get(ch) ?? ch);

  export const decodeTocSeparator = (s: string): string =>
    s.replace(/\^[tymns]/g, (code) => CHAR_BY_CODE.get(code) ?? code);
  ```
  - 주의: `decodeTocSeparator`는 `^t`·`^y`·`^m`·`^n`·`^s`만 치환하고, 그 외 `^`는 리터럴로 남긴다.
- **테스트**: `lib/separator-encoding.test.ts`가 있으면 확장, 없으면 신규: round-trip(encode→decode)이 각 프리셋 문자에 대해 항등, `decodeTocSeparator("A^tB")` → `A\uE000B`, `decodeTocSeparator("^x")` → `"^x"`(미지원 코드 리터럴).
- **완료 조건**: `pnpm tsc --noEmit` + 테스트 PASS.
- **의존**: WU-16(프리셋 상수는 dist 재빌드로 노출).

#### WU-21 `toc-style-form.tsx` (공용 폼)

- **목적**: InDesign New/Edit TOC Style 대화상자의 폼을 단일 컴포넌트로.
- **파일**: [NEW] `packages/layout-editor/src/components/dialog/toc-style-form.tsx`
- **변경**:
  ```tsx
  export type TocStyleDraft = Omit<TocStyleDefinition, "id">;
  export type TocStyleFormProps = {
    value: TocStyleDraft;
    onChange: (next: TocStyleDraft) => void;
    pageData?: DocumentData;         // 문단/문자 스타일 목록 단일 소스
    showName?: boolean;              // 스타일 편집기에서만 true
    disabledIncludeBookDocumentsReason?: string; // 북 미열림 안내(툴팁)
  };
  ```
  - 섹션 구성(라벨·상태 규칙):
    1. (showName) `목차 스타일 이름` Input.
    2. `제목` Input + `제목 단락 스타일` Select(`[없음]`+문단 스타일).
    3. 이중 목록: 좌 `포함된 단락 스타일`(수준 포함 표시, 1건 선택), 우 `다른 단락 스타일`(미포함 문단 스타일). 버튼 `추가 >>`/`<< 제거` + 우측 목록 더블클릭 = 추가. **추가 시 수준 기본값 = 직전 포함 항목의 수준 + 1**(최대 9, 첫 항목 1) — `prev.length + 1` 금지.
    4. `옵션 더 보기 / 간단히 보기` 토글(기본 간단히): 선택된 포함 스타일의 `항목 문단 스타일` Select([같은 스타일] `sameAsSource` / [기본 문단 스타일] 미지정 / 문단 스타일들), `수준` UnitInput(1..9), `페이지 번호` Select(항목 뒤/항목 앞/번호 없음), `페이지 번호 문자 스타일` Select([없음]+문자 스타일), `항목과 번호 사이` Input(`encodeTocSeparator`) + `특수문자` Select(프리셋 선택 시 **필드 전체를 해당 문자로 교체**), `구분자 문자 스타일` Select([없음]+문자 스타일), `가나다순 정렬` Checkbox.
    5. 옵션 Checkbox: `PDF 책갈피 만들기`(기본 on), `기존 목차 바꾸기`(기본 on), `원본 단락에 텍스트 앵커 만들기`(기본 off), `한 문단으로 이어 쓰기`(Run-in), `숨겨진 프레임의 텍스트 포함`, `북 문서 포함`(**disabled** + 툴팁 "북이 열려 있지 않아 사용할 수 없습니다"), `번호 문단` Select(전체 단락 포함/번호만 포함/번호 제외).
  - 스타일 목록 헬퍼는 **`./index-style-options`의 `getDocumentStyleItems`·`NONE_STYLE_VALUE`·`toOptionalStyleName`을 재사용**(복제 금지).
  - 모든 Select는 `items` prop으로 라벨 표시(`RULES.md#select`). 밀도 규칙(`text-xs`, `size="sm"`, `DialogContent sm:max-w-[640px]`) 준수.
- **테스트**(신규 `toc-style-form.test.tsx`): jsdom + `FeaturesProvider`/`EditManagerProvider`(필요 시) —
  1. 스타일 추가 시 수준 = 직전+1(첫 항목 1).
  2. `[같은 스타일]` 선택 → draft.entries[i].entryStyle === { type: "sameAsSource" }.
  3. 특수문자 `^y` 선택 → `betweenEntryAndNumber === "\t"`.
  4. `북 문서 포함` 체크박스 disabled.
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/components/dialog/toc-style-form.test.tsx` PASS.
- **의존**: WU-20.

#### WU-22 `toc-style-dialog.tsx` 개편 (단일 스타일 편집기)

- **목적**: `TocStyleForm`을 감싼 이름 지정 편집기.
- **파일**: [REWRITE] `packages/layout-editor/src/components/dialog/toc-style-dialog.tsx`
- **변경**: props `{ open, onOpenChange, pageData, initialStyle?, onSaved? }`. 내부에서 `TocStyleDraft` 상태 + `TocStyleForm`(showName=true). 저장 시 `canonicalize` 후 `editManager.upsertTocStyle({ id: initialStyle?.id ?? \`toc-${crypto.randomUUID()}\`, ...draft })` + `onSaved?()` 호출.
- **테스트**: 기존 `long-doc-ui.test.tsx`의 TOC UI 케이스가 이 컴포넌트를 간접 사용하므로 회귀 확인. 신규 폼 케이스는 WU-21.
- **완료 조건**: `pnpm tsc --noEmit` + 관련 vitest PASS.
- **의존**: WU-21.

#### WU-23 `toc-style-manager-dialog.tsx` (관리 대화상자)

- **목적**: InDesign `Layout > Table of Contents Styles…` 대응(New/Edit/Delete).
- **파일**: [NEW] `packages/layout-editor/src/components/dialog/toc-style-manager-dialog.tsx` + [MODIFY] `src/components/dialog/index.ts`
- **변경**: props `{ open, onOpenChange, pageData }`. 등록 목록(스타일 이름 + 선택) + `새 스타일…`/`편집…`(→ `TocStyleDialog` 열기, initialStyle=선택)/`삭제`(선택 스타일 `deleteTocStyle`, 인스턴스·스토리 유지)/`닫기`. `[Delete]`는 확인 없이 즉시(다른 스타일 관리 대화상자와 동일 패턴 — `cross-ref-format-dialog.tsx` 참조).
- **테스트**: 신규 `toc-style-manager-dialog.test.tsx` — 목록 렌더, 삭제가 `deleteTocStyle` 호출, 편집이 `TocStyleDialog`에 initialStyle 전달.
- **완료 조건**: `pnpm tsc --noEmit` + 테스트 PASS.
- **의존**: WU-22.

#### WU-24 `toc-dialog.tsx` 재구성 (생성 대화상자)

- **목적**: InDesign `Layout > Table of Contents…` 대응 — 스타일 선택 + 폼 + 확인(저장+생성).
- **파일**: [REWRITE] `packages/layout-editor/src/components/dialog/toc-dialog.tsx`
- **변경**:
  - props `{ open, onOpenChange, pageData }` 유지. `resolveTocPlacedTargetFrameId`는 그대로 export(기존 `long-doc-ui.test.tsx` 의존).
  - 상단: `목차 스타일` Select + `스타일 관리…` 버튼(→ `TocStyleManagerDialog`). 스타일 선택 시 그 스타일로 draft 로드; 스타일 없으면 안내 문구.
  - 본문: `TocStyleForm`(showName=false).
  - Footer: `취소` / `스타일 저장`(`upsertTocStyle`만) / `확인`(`saveTocStyleAndGenerateToc`).
  - `확인` 로직:
    ```tsx
    const target = resolveTocPlacedTargetFrameId(pageData, editManager?.focusedTextFrame?.id);
    const inst = editManager?.saveTocStyleAndGenerateToc({ id: selectedStyleId, ...draft }, target, { placement: target !== undefined ? "auto" : "place-gun" });
    if (inst === null && target === undefined) { /* Place Gun 대기 — 다이얼로그만 닫음 */ }
    onOpenChange(false);
    ```
  - InDesign 대비 **채택 편차 명시**: "확인 = 스타일 저장 + 생성"(InDesign의 Save Style 없이 생성하면 설정이 1회만 적용되는 함정을 회피 — §2.4, [Adobe Community](https://community.adobe.com/questions-671/indesign-table-of-contents-resets-to-previous-settings-864530)).
- **테스트**: `long-doc-ui.test.tsx`의 `resolveTocPlacedTargetFrameId` 케이스 유지 + 신규 `toc-dialog.test.tsx`: 스타일 선택 → draft 로드, 확인 시 `saveTocStyleAndGenerateToc` 호출, 스타일 없음 안내.
- **완료 조건**: `pnpm tsc --noEmit` + 테스트 PASS.
- **의존**: WU-21, WU-23.

#### WU-25 리본·배선

- **목적**: InDesign 3개 진입점(생성/업데이트/스타일 관리).
- **파일**:
  - [MODIFY] `packages/layout-editor/src/components/ribbon/long-doc-ribbon-group.tsx`
  - [MODIFY] `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx`
  - [MODIFY] `packages/layout-editor/src/components/layout-editor.tsx`
- **변경**:
  - `LongDocRibbonGroupProps`에 `onOpenTocStyles?: () => void` 추가.
  - 목차 드롭다운 항목: `목차 생성…`(기존 `onOpenTocDialog`, 라벨 변경) / `목차 업데이트`(기존) / `DropdownMenuSeparator` / `목차 스타일…`(신규 `onOpenTocStyles`).
  - `editor-ribbon.tsx`에 `onOpenTocStyles` prop 통과(156~157, 392~393 근처).
  - `layout-editor.tsx`: `const [tocStylesDialogOpen, setTocStylesDialogOpen] = React.useState(false);` + `onOpenTocStyles={() => setTocStylesDialogOpen(true)}` + 렌더(`TocStyleManagerDialog`).
- **테스트**: `long-doc-ui.test.tsx`의 `LongDocRibbonGroup` 케이스에 "목차 스타일…" 렌더 단언 추가.
- **완료 조건**: `pnpm tsc --noEmit` + 테스트 PASS.
- **의존**: WU-23.

#### WU-26 포커스 기반 갱신 대상 해석

- **목적**: "목차 업데이트"가 포커스된 목차 프레임의 스타일만 갱신(InDesign §2.4).
- **파일**: [MODIFY] `packages/layout-editor/src/components/layout-editor.tsx`
- **변경**: `onUpdateToc` 핸들러(현행 3923)를
  ```tsx
  onUpdateToc={() => {
    const manager = editManagerRef.current;
    if (!manager) return;
    const styleId = findTocInstanceForFrame(pageData, manager.focusedTextFrame?.id)?.tocStyleId;
    manager.updateToc(styleId);
  }}
  ```
  (`findTocInstanceForFrame`은 engine export). `pageData` 스냅숏이 낡을 수 있으므로, `manager.getStories()` 기반 재확인은 하지 않는다(포커스 프레임 id는 DOM 실상태 — `focusedTextFrame?.id`가 단일 소스).
- **테스트**: 엔진 단위(WU-09)로 `findTocInstanceForFrame` 검증; UI는 기존 테스트 회귀.
- **완료 조건**: `pnpm tsc --noEmit` + vitest PASS.
- **의존**: WU-16.

#### WU-27 Place Gun 연동 (패널 표시)

- **목적**: `story` 항목의 Place Gun 패널 표시 + 배치 후 UX 정합.
- **파일**:
  - [MODIFY] `packages/layout-editor/src/components/pane/place-gun-panel.tsx`
  - [MODIFY] `packages/layout-element/src/edit/place-gun-controller.ts`(필요 시 — WU-13 잔여)
- **변경**: `item.contentType === 'story'` 아이콘·표시 추가(`ListTree` lucide 아이콘 + 제목 그대로). headless `placeGunItem(targetId, item)`에 `story` 항목을 주면 자동 rect 배치(WU-14 `_resolveTocStoryRect` 기본 경로)로 동작하므로 별도 매핑 없음. 호스트 `apps/cts/layout`의 `appendToPlaceGun`은 `[...current, item]` 확장이므로 `story` 항목도 보존됨 — 변경 불필요(확인만).
- **테스트**: `place-gun-panel.test.tsx`가 있으면 `story` 항목 렌더 케이스 추가(없으면 신규 금지 — 회귀 확인).
- **완료 조건**: `pnpm tsc --noEmit` + 테스트 PASS.
- **의존**: WU-14.

#### WU-28 Preflight `toc-style-missing`

- **목적**: C-2 잔여(스타일 삭제 후 자동 갱신 불가)를 경고로.
- **파일**:
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/toc-style-missing.rule.ts`
  - [MODIFY] `packages/layout-editor/src/lib/preflight/rules/index.ts`
  - [MODIFY] `packages/layout-editor/src/lib/preflight/preflight-types.ts` (`PreflightRuleId` 유니언에 `'toc-style-missing'` 추가, 33행 주석 "34개"→"35개")
  - [MODIFY] `packages/layout-editor/src/lib/preflight/preflight-runner.test.ts` (54~56행 카운트 34→35)
  - [MODIFY] `packages/layout-editor/src/lib/preflight/rules/long-doc-preflight.test.ts`
- **변경**:
  ```ts
  export const tocStyleMissingRule: PreflightRuleDefinition = {
    id: "toc-style-missing",
    category: "document-reference",
    title: "목차 스타일 누락",
    description: "생성된 목차의 스타일 정의가 삭제되어 자동 갱신이 불가능합니다.",
    defaultSeverity: "warning",
    profiles: ["dtp", "web"],
    evaluate: (ctx) => { /* tocInstances의 tocStyleId가 tocStyles에 없으면 issue */ },
  };
  ```
  - `index.ts`의 `DEFAULT_PREFLIGHT_RULES`에 `tocStyleMissingRule` 추가(34→35).
- **테스트**: `long-doc-preflight.test.ts`에 "스타일 삭제된 인스턴스 → toc-style-missing + 위치(목차 프레임)" 케이스 추가.
- **완료 조건**: `pnpm tsc --noEmit` + `pnpm vitest run src/lib/preflight/preflight-runner.test.ts src/lib/preflight/rules/long-doc-preflight.test.ts` PASS.
- **의존**: WU-16.

#### WU-29 editor-commands 검증 보강

- **목적**: 신규 스키마 필드가 execute 경로에서 타입·동작 정합.
- **파일**: [MODIFY] `packages/layout-editor/src/lib/editor-commands.test.ts`
- **변경**: `toc.setStyle` 케이스에 신규 필드(`numberedParagraphs: "includeNumbersOnly"`, `entryStyle: { type: "sameAsSource" }`, `runIn: true`)가 `upsertTocStyle`로 정상 전달됨을 단언. 코드 변경 없이 테스트만(스키마 추론이 `TocStyleDefinition`에 할당 가능해야 함).
- **완료 조건**: `pnpm tsc --noEmit` + 해당 테스트 PASS.
- **의존**: WU-19.

#### WU-30 편집기 문서 동기화

- **파일**:
  - [MODIFY] `packages/layout-editor/docs/FEATURES.md` (toc 행 갱신: 다이얼로그·스타일 관리·Place Gun 배치 진입점)
  - [MODIFY] `packages/layout-editor/docs/PREFLIGHT.md` (규칙 표에 `toc-style-missing` 추가, 개수)
  - [MODIFY] `packages/layout-editor/AGENTS.md` (PREFLIGHT "34규칙"→"35규칙")
- **완료 조건**: 문서 반영.
- **의존**: WU-28.

#### WU-31 편집기 통합 검증

- **검증**: `packages/layout-editor` `pnpm tsc --noEmit` 0 에러 + `pnpm vitest run` 전체 PASS + `apps/cts/layout` `pnpm tsc --noEmit` 0 에러(dist 재빌드 후).
- **완료 조건**: 0 실패.
- **의존**: WU-20~WU-29.

### P7. 최종 검증

#### WU-32 최종 회귀·보고

- **검증**:
  1. `packages/layout-element`: `pnpm tsc --noEmit` + `pnpm vitest run` + `pnpm verify:engine` + `pnpm verify:engine-dom-free` — 0 실패.
  2. `packages/layout-element/src/engine/long-doc-byte-identity.test.ts` + `apps/pdf-gen/src/document-pdf/long-doc-byte-identity.test.ts` — 목차 미사용 문서 byte-identity 유지.
  3. `packages/dto`·`packages/layout-editor`·`apps/pdf-gen`·`apps/cts/layout` 각각 `pnpm tsc --noEmit` 0 에러 + 테스트 PASS.
  4. 수동 확인: TOC 생성 → Place Gun 배치 → 목차 업데이트 → 스타일 삭제(프리플라이트 경고) → PDF 북마크/링크.
- **완료 조건**: 4항 전부 통과 + 미검증 항목(U-*)은 보고에 명시.
- **의존**: WU-31.

---

## 7. 완료 체크리스트 (전 단계 통과 시에만 완료 선언)

- [x] WU-00 기준선·승인 2건 기록 (구현 세션에서 ① `layout-element` 수정·② dist 빌드 승인을 소비, 2차 검증에서 dist 재빌드를 재승인·실행)
- [x] P1~P3: 엔진 타입·함수·Place Gun 전부 구현 + `verify:engine-dom-free`·`verify:engine`(36항목) 통과
- [x] P3 말미: `packages/layout-element` `pnpm build`(2차 검증에서 승인·실행, `check-dist-stamp` OK `5a302a7359a4`)
- [x] P4: `toc-pdf.test.ts` PASS(북마크 계층·링크 어노테이션 정확 값 — 재빌드된 `dist` 기준으로 재확인)
- [x] P5: dto 스키마·카탈로그 갱신 + 카운트 62 유지
- [x] P6: 다이얼로그·리본·Place Gun 패널·프리플라이트 구현 + `toc-style-missing`(34→35)
- [x] P7: 전 패키지 tsc·테스트 0 실패 + byte-identity 완료 (2차 검증 기준, 재빌드된 `dist` 기준)
   - [ ] P7 수동 확인: 브라우저에서 TOC 생성 → Place Gun 배치 → 목차 업데이트 → 스타일 삭제(프리플라이트 경고) → PDF 북마크/링크 — **미실행**(jsdom·엔진·PDF e2e 테스트로만 대체 확인). 사용자 수동 확인에서 "옵션 더 보기" 결함 1건이 발견되어 수정했다(§11 7항).
- [x] 문서 동기화(ENGINE.md·API.md·EDITING_PLACE_GUN.md·FEATURES.md·PREFLIGHT.md·AGENTS.md)
- [ ] 커밋: 사용자 명시 요청 시에만, Conventional Commits(`feat(toc): ...`)

---

## 8. 금지 사항

- 목차 구간 rect를 "프레임 전체 rect"로 근사하거나, `getSelectionRects` 우회 금지 — `collectRangeHits` + `getSelectionRects` 단일 경로.
- `includeListNumbering`/`entryStyleName`을 신규 코드에서 **쓰기 금지**(읽기만 `resolveToc*` 경유).
- `toc.generate`/`toc.update`의 역연산 op화를 억지로 시도하지 않는다(기존 "client history owns rollback" 경고 유지 — `editor-commands.ts`의 `pushSnapshotRollbackWarning`).
- 목차 배치를 위해 `PlaceGunController`를 우회한 별도 드래그/좌표 로직 신설 금지.
- `SelectValue` raw 값 표출 금지(`items`/children 함수 사용).
- `packages/ui`에 목차 전용 컴포넌트 추가 금지(복합 UI는 `layout-editor` dialog).
- 점선 리더·탭 정지점을 "구분자 문자열 반복" 등으로 근사 금지(후속 §10).
- 목차가 만든 `ta-toc-*` 앵커를 `createTextAnchors` OFF 시에 제거하는 "정리" 로직 추가 금지 — InDesign은 `makeAnchor` 목적지를 재생성해도 제거하지 않는다(§1.7.3, §2.2). 앵커 레지스트리는 상호참조와 공유되므로 무단 제거는 상호참조 `unresolved`를 유발한다.
- `note-numbering.ts`의 `DERIVED_STORY_ROLES`·`cross-ref-engine.ts`의 제외 목록에서 `toc`를 빼지 않는다(목차 스토리는 각주/미주 번호·상호참조 대상에서 계속 제외 — §1.7.1).

---

## 9. 북(Book) 확장 계약 (다음 턴 대비)

이번 턴에 세워둔 심(scope·`documentIndex`·`includeBookDocuments`)으로 북 턴은 다음을 추가한다. **이 계획에서는 구현하지 않는다.**

1. **북 모델**: 북 = 문서의 순서 배열(호스트/호스트 패널). 북 패널·문서 순서 UI는 별도 기능.
2. **페이지 번호 이어감**: `TocSourceDocument`에 북 페이지 번호 계약을 추가한다. 후보(단일 소스 재사용): 북 전체 페이지 목록을 문서 순서로 결합해 `resolvePageEffectiveNumbers`에 통째로 넘기고, 결과를 문서별로 슬라이스한다. 문서 시작(섹션 재시작) 정책은 `resolvePageEffectiveNumbers`의 explicit 번호 규칙을 재사용하되 "역행 재시작 허용" 여부를 북 턴에서 결정한다.
3. **앵커 분산 삽입**: `createTextAnchors`일 때 `attachTextAnchorsForToc`를 `documentIndex`별로 각 소스 문서에 적용(이번 WU-07 필터가 그 심).
4. **다중 문서 링크/북마크 오프셋**: `TocGeneratedEntry`에 `documentIndex`(omit-when-zero)를 추가하고, pdf-gen이 문서 결합 시 `pageIndex`에 앞 문서 누적 페이지 수를 더한다(단일 문서는 0이므로 무변화).
5. **`Include Book Documents`**: 엔진은 소스 범위가 북(여러 문서)일 때만 이 값을 해석. UI의 비활성 체크박스는 북 기능이 열리면 활성화.
6. **`Update Entire Book`**: 북 내 모든 TOC 인스턴스를 순차 `refreshTocInstances`.

---

## 10. 범위 밖·후속 (계약 명시)

각 후속은 "선행 기능"이 있어야 하며, 이 계획은 데이터 이전(migration)이 불필요하도록 심만 확보한다.

| 후속 | 선행 기능 | 비고 |
|---|---|---|
| 문단 스타일 **탭 정지점·리더**(점선 목차) | 텍스트 엔진 탭 정지점 모델 | InDesign "탭이면 항목 문단 스타일의 탭 리더가 나타난다". 우리 `NORMAL_TAB_CHAR`에 탭 정지점 의미를 부여하면 TOC 데이터는 이전 불필요. 3개 렌더러(DOM·canvas·print)·커서 매핑·선택 rect를 함께 고쳐야 하므로 별도 계획 |
| **Remove Forced Line Break** | 엔진 강제 줄바꿈(Shift+Enter) 개념 | 도입 시 `collectTocEntries`에서 항목 텍스트의 강제 줄바꿈을 제거하는 옵션으로 추가 |
| 섹션 번호/접두사 페이지 번호 | 페이지 섹션 번호 스타일 | TOC·상호 참조·색인이 공유할 페이지 라벨 해석기 |
| 정렬 = 문서 기본 언어 | `TextStyle.language`(문자 언어 속성) | 도입 시 `DEFAULT_TOC_SORT_LANGUAGE` 소비 지점만 변경 |
| **Load**(다른 문서에서 스타일) | 호스트 문서 선택 API | `layout-editor`에 `onLoadTocStyles?: () => Promise<TocStyleDefinition[] | null>` 계약 + 엔진 순수 병합 함수 |
| Bookmarks/Hyperlinks **패널**(수동 북마크·중첩·재정렬) | 수동 북마크 레지스트리 | TOC가 만든 북마크와의 "끝으로 이동" 동작 포함 |

---

## 부록 A. 참조 파일·심볼 목록 (구현 시 재확인)

- 탭 문자의 엔진 조판: `packages/layout-element/src/engine/text-frame-engine.ts` `_computeCharOffsets`(1347, `tabIdx` 분기) — `RIGHT_INDENT_TAB_CHAR`는 폭 0 + 후속 텍스트 우측 정렬.
- 특수문자 폭: `text-frame-engine.ts` `_charWidthMm`(848) — 공백/`NORMAL_TAB_CHAR`는 `spaceRatio × fontSize`, 그 외 폰트 글리프 or 폴백.
- 프레임 로컬 히트: `cross-ref-engine.ts` `collectRangeHits`(838, WU-08에서 export).
- 문서 읽기 순서: `document-walker.ts` `collectTextFramesInReadingOrder`(165).
- 문단 목록 번호: `paragraph-list-marker.ts` `resolveParagraphListMarkerTexts`(37).
- 자동 프레임 상수: `edit-manager.ts` `AUTO_STORY_FRAME_FALLBACK_PADDING_MM`/`AUTO_STORY_FRAME_MIN_SIZE_MM`(111~112).
- 커밋 단일 경로: `edit-manager.ts` `_commitDocumentMutation`(6892).
- Place Gun 좌표 변환: `place-gun-controller.ts` `_screenToContainerMm`(1273).
- pdf-gen 매퍼: `extract-post-data.ts` `extractCrossRefLinkAnnotations`(300)·`extractTocPdfOutlines`(317).
- 스타일 목록 헬퍼: `packages/layout-editor/src/components/dialog/index-style-options.ts`.

---

## 11. 작업 로그

### 2026-12-16 — 구현 검증 및 결함 보완 완료

1. **전수 검증(엔진·에디터 UI/DTO·PDF 출력 3개 트랙 병렬 감사)**
   - **적발된 주요 결함**:
     - `apps/pdf-gen/src/document-pdf/toc-pdf.test.ts(148)`: `PDFNumber.numberValue` private 접근으로 `tsc --noEmit` 실패(BLOCKER) 및 `/Link /GoTo`, `bookmarks=false`, U-3(스타일 삭제 후 아웃라인 유지), 임시 디렉터리 정리 단언 미흡.
     - `packages/layout-element`: Run-in 제목 뒤 `"\n"` 누락(블록 수·문단 수 불일치) 및 이를 단언하는 테스트, Place Gun 스토리 배치(`_planStory`/`_placeTocStory`/`_resolveTocStoryRect`) 테스트 부재, `placeItem` 실패 시 `placed: true` 반환, 기존 인스턴스 `story-bind` 프레임 미연결, `generateToc(place-gun)` 중복 장전 시 자동 배치 폴백, `_placeTocStory` 프레임 리터럴 중복, `isTocPdfInteractive` 빈 스냅샷 일관성 결함, `ENGINE.md` `isTocOutOfDate` 오기 및 `§ 29.x` 표기.
     - `packages/layout-editor` & `packages/dto`: 계획서 명시 테스트(`toc-dialog.test.tsx`, `toc-style-manager-dialog.test.tsx`, `long-doc-ui.test.tsx` 리본 항목) 누락, `disabledIncludeBookDocumentsReason` 미전달, `toc-dialog` 객체 참조 의존 초안 초기화 및 `void inst;` 데드코드, 스타일 0개일 때 인라인 생성 불가, `canonicalizeTocStyle` 미호출, 구분자 Select 코드 단독 표기 및 정규식 중복, 접근성(`Button`/`Label`/`listbox`/`option`) 미흡, `PREFLIGHT.md` 행 번호 `"0"` 오기.
2. **수정 적용**
   - `packages/layout-element`: `toc-engine.ts` Run-in 개행 보완, `place-gun-controller.ts`·`edit-manager.ts`·`place-gun.type.ts` Place Gun 스토리 커밋 결과·계획 거부·중복 장전 가드·`buildAutoStoryFrame` rectOverride 재사용·여백 기본 사각형 적용, `toc.type.ts` `isTocPdfInteractive` 빈 스냅샷 일관화, `cross-ref-engine.ts` `CrossRefLinkRect["rects"]` 재사용, `toc-engine.test.ts`·`long-doc-edit-commands.test.ts`·`toc.type.test.ts` 테스트 보강, `ENGINE.md`·`API.md` 동기화.
   - `packages/layout-editor` & `packages/dto`: `toc-dialog.test.tsx`·`toc-style-manager-dialog.test.tsx` 신설 및 `long-doc-ui.test.tsx` 보강, `toc-style-form.tsx`·`toc-dialog.tsx`·`toc-style-dialog.tsx`·`toc-style-manager-dialog.tsx`·`separator-encoding.ts`·`layout-agent-executor.ts` 수정, `PREFLIGHT.md`·`long-doc-preflight.test.ts`·`editor-commands.test.ts`·`layout-op.schema.test.ts` 보강.
   - `apps/pdf-gen`: `toc-pdf.test.ts` `.asNumber()` 수정 및 `/Link /GoTo`·`/Outlines`·`bookmarks=false`·레거시·U-3·`afterEach` 정리 검증 추가, `extract-post-data.ts` `TocEntryLinkRect` 타입 재사용.
3. **검증 결과 (2026-12-16 수정 후)**
   - `pnpm tsc --noEmit` 통과: `apps/cts/layout`, `packages/layout-element`, `packages/dto`, `packages/layout-editor`, `apps/pdf-gen` 모두 0 에러.
   - `vitest run` 통과:
     - `packages/layout-element` (TOC/장문/타입/byte-identity 4개 파일): 38개 테스트 통과, `verify:engine-dom-free` 통과.
     - `packages/dto`: 3개 파일, 32개 테스트 통과.
     - `packages/layout-editor`: 88개 파일, 837개 테스트 통과.
     - `apps/pdf-gen`: 23개 파일, 102개 테스트 통과.
4. **미검증·대기 항목**
   - `packages/layout-element` `pnpm verify:engine`: 샌드박스 네트워크 제한(`EAI_AGAIN`)으로 미실행.
   - `packages/layout-element` `pnpm build`: 사용자 승인 대기 중(미실행으로 인해 하위 소비 패키지는 직전 `dist` 기준 검증 상태).
   - 수동 UI/PDF 확인 및 `git commit` 대기.

### 2026-12-16 — 2차 독립 검증 및 보완 (에이전트 위임 없이 직접 검증)

1. **검증 방법**: WU별 인수 조건(파일·함수·테스트·완료 명령)을 실제 코드·테스트·명령 결과와 대조했다. 테스트가 통과만 하는지는 실험으로 확인했다.
   - 해시 안정: 변경 전 `toc-engine.ts`(git HEAD)와 변경 후 코드로 같은 레거시 스타일 3종(`includeListNumbering` true/false/생략)의 `sourceHash`를 계산해 동일함을 확인.
   - 우측 들여쓰기 탭: `^y` 구분자 목차에서 페이지 번호 rect의 우측 끝이 목차 프레임 우측 끝(95mm)과 일치함을 확인.
   - Place Gun 클릭 경로: 실제 `EditManager`로 페이지/프레임 mousedown을 호출해 `placeGunBefore → layoutAdd → placeGunAfter` 순서와 커밋 결과를 확인.
   - `verify:engine`은 이 환경에서 36항목 전부 통과했다(1차 로그의 "네트워크 차단으로 미실행"은 더 이상 해당 없음).

2. **발견하여 수정한 결함**
   - `packages/layout-element`
     - **WU-07 검증 공백**: `attachTextAnchorsForToc`가 비공개라 `documentIndex` 필터를 검사하는 테스트가 단일 문서 경로만 되풀이했다(필터를 지워도 통과). 함수를 export하고 2-문서 범위에서 문서별 앵커 생성을 직접 단언했다.
     - **수동 편집 후 하이퍼링크 어긋남**: 갱신 없이 목차 텍스트를 편집하면 스냅샷 `textRange`가 현재 스토리 본문과 어긋나 PDF 링크가 잘못된 위치에 나왔다. `collectTocEntryLinkRects`가 스토리 평문 구간이 스냅샷 텍스트와 다른 항목의 링크를 내보내지 않도록 했다(갱신하면 복원). 엔진 테스트와 문서 라운드트립(`LayoutDocumentElement`) 테스트로 고정.
     - **Place Gun 목차 rect 중복**: 클릭점 rect가 DOM 요소 getter를 읽고 기본 rect 수식을 `buildAutoStoryFrame`과 따로 반복했다. 문서 데이터(`PageData`) 기반 `buildTocStoryFrameAtPoint` 하나로 정리했다.
     - **클릭 경로 중복**: `handleDocumentMouseDown`의 story 분기가 element 배치 흐름을 그대로 복제했고 주석도 "element 항목만 처리"로 낡았다. `_placeFromDocumentClick` 하나로 합쳤다.
     - **클릭 경로 테스트 부재**: 사용자가 쓰는 페이지/프레임 클릭 배치에 테스트가 없었다(headless 경로만 있음). 실패 시 큐 유지·이벤트 순서·클릭점 좌표·`story-bind`를 단언하는 테스트를 추가했다.
     - **문서 누락**: `docs/API.md`의 `PlaceGunItem` 타입 목록과 `docs/EDITING_PLACE_GUN.md`의 컨텐츠 종류·실패 사유·헬퍼 목록에 `story`가 빠져 있었다. §4.7을 추가하고 목록을 맞췄으며, `AGENTS.md` 문서 로딩 표에 TOC 행을 두었다.
   - `packages/layout-editor`
     - **역연산 op 필드 누락**: `toc.setStyle`의 역연산이 이전 스타일을 그대로 담아, 스키마에서 제거된 레거시 필드(`entryStyleName`·`includeListNumbering`)가 재제출 때 조용히 사라졌다. `canonicalizeTocStyle`로 정규화하고 스키마 재파싱·롤백을 단언했다.
     - **자기참조 테스트**: `long-doc-ui.test.tsx`의 `onUpdateToc` 케이스가 테스트 안에서 핸들러를 다시 구현해 운영 배선을 검증하지 않았다. 제거했다(엔진 단위 `findTocInstanceForFrame` 검증은 유지).
     - **문구 고정 단언**: 관리 대화상자 안내 문구를 정규식으로 고정한 단언을 제거했다.
     - **중복·정리**: `toc-dialog` 확인의 같은 동작 이중 분기, 기본값과 같은 `disabledIncludeBookDocumentsReason` 재전달, 미사용 export(`TOC_MIN_LEVEL`·`TOC_MAX_LEVEL`), `[없음]` 문자 스타일 항목 수동 조립(`getDocumentStyleItems`로 대체).

3. **계획과 다른 점 중 그대로 둔 것**
   - Run-in에서 제목 뒤 `\n`: 계획 코드에는 없었지만 블록 수와 문단 수가 어긋나므로 1차 수정(개행 추가)이 맞다.
   - Place Gun 경로의 확인: 계획 §4.4는 "OK 시점에는 커밋하지 않음"이지만, 스타일이 문서에 있어야 배치 시 생성할 수 있어 확인 시 스타일을 먼저 1 커밋으로 저장하고 배치 때 다시 1 커밋한다(2 Undo). 채택 편차(확인 = 스타일 저장 + 생성)와 일치한다.
   - 목차 텍스트를 수동 편집한 상태는 `toc-out-of-date`에 잡히지 않는다(스냅샷 설계). 링크는 안전하게 만들지 않을 뿐 갱신 안내는 하지 않는다.

4. **검증 결과 (2차 검증·dist 재빌드 후)**
   - `pnpm tsc --noEmit` 0 에러: `apps/cts/layout`, `packages/layout-element`, `packages/dto`, `packages/layout-editor`, `apps/pdf-gen`.
   - `vitest run`: `layout-element` 103파일 1150개, `layout-editor` 89파일 840개(6항 테스트 포함), `pdf-gen` 23파일 102개, `dto` 3파일 32개 — 전부 통과.
   - `layout-element`: `verify:engine` 36항목, `verify:engine-dom-free`, `check-dist-stamp`(OK `5a302a7359a4`) 통과. `long-doc-byte-identity`(layout-element·pdf-gen) 포함.

5. **남은 항목**
   - 브라우저 수동 확인(WU-32 4항)은 실행하지 않았다.
   - `packages/layout-editor/src/hooks/use-page-focus.test.ts`의 타이머가 테스트 종료 후 남아 병렬 부하에서 `DOMRect is not defined` 미처리 예외를 1회 냈다(목차 변경과 무관한 기존 문제, 단독 실행에서는 통과).
   - 우측 들여쓰기 탭 앞 글자의 선택 rect는 탭 위치까지 넓어져 링크 rect가 항목과 번호 사이 공백까지 포함한다(엔진 `getSelectionRects`의 기존 동작).
   - `git commit` 대기.

6. **Undo/Redo 배선 확인 (추가 질문)**
   - 배선: 목차 명령(스타일 저장·생성·갱신·스타일 삭제)은 `_commitDocumentMutation` → `documentMutation` → 호스트 `pushSnapshot`으로 각각 1 스냅샷이다. Place Gun 클릭 배치는 `placeGunBefore`~`placeGunAfter` 배치 구간으로 중간 이벤트를 묶고 배치 후 1 스냅샷을 push한다. 에이전트 op는 `applyLayoutOps`가 배치 단위로 1 스냅샷을 push한다.
   - 실제 편집기 마운트 검증을 `layout-editor-toc-undo.integration.test.tsx`로 추가했다(자동 배치·Place Gun 배치·업데이트/스타일 삭제의 Undo/Redo 복원). Place Gun 경로는 스타일 저장과 배치가 두 Undo 단계다.
   - `layout-editor` 테스트 수가 837개에서 840개로 늘었다(통과).

7. **목차 스타일 대화상자 "옵션 더 보기" (사용자 수동 확인에서 지적)**
   - 증상: 포함된 단락 스타일이 없으면 토글을 펼쳐도 표시되는 것이 없었다(라벨과 화살표만 바뀜). "옵션 더 보기"는 "포함됨" 목록에서 선택한 스타일의 항목별 옵션(항목 문단 스타일·수준·페이지 번호 위치와 문자 스타일·항목과 번호 사이 구분자와 문자 스타일·가나다순 정렬)을 펼치는 토글이다.
   - 수정: 펼치면 항상 옵션 영역이 표시되고, 선택된 포함 스타일이 없으면 컨트롤을 비활성화한 채 안내 문구를 함께 보여준다. 문서에 단락 스타일 자체가 없을 때는 "다른 스타일" 목록에 그 사실을 따로 알린다.
   - 검증: `toc-style-form.test.tsx`에 "포함 스타일 없이 펼쳐도 옵션이 표시되고 비활성이다가 스타일을 포함하면 활성된다" 단언 추가(수정 전 코드에서 실패 확인).

8. **목차 대화상자 표시 문제 2건 (사용자 수동 확인에서 지적) — 실제 브라우저로 확인**
   - `번호 문단` 라벨 줄바꿈: 같은 행의 Select 트리거가 `width: 100%`라 라벨이 함께 줄어들어 마지막 글자가 다음 줄로 넘어갔다. 라벨에 `shrink-0`을 추가했다. 실측(폭 1000px, 라벨과 트리거가 같은 행): 수정 전 라벨 높이 32px·두 줄, 수정 후 16px·한 줄.
   - `스타일 관리…` 버튼: 테두리 없는 버튼이라 라벨처럼 보였다. 테두리가 있는 버전으로 바꿨다. 같은 이유로 `<< 제거`·`추가 >>`도 테두리가 있는 버전으로 통일했다.
   - 확인 방법: `apps/cts/layout`의 Vite 개발 서버에 임시 페이지를 띄워 실제 `TocDialog`를 렌더하고 계산된 크기와 스크린샷으로 확인했다(임시 페이지는 삭제). `layout-editor` 타입 검사 오류 0, 테스트 841개 통과.

9. **목차 스타일 목록 대화상자 버튼 배치 (사용자 지적)**
   - `새 스타일…`·`편집…`·`삭제`는 목록에 대한 작업 버튼인데 하단 버튼 영역(`DialogFooter`)에 놓여 있어, `DialogFooter`가 직접 자식 버튼에만 강제하는 높이(h-8)와 어긋나 `닫기`와 높이가 달랐다. 세 버튼을 본문(목록 아래)의 한 줄로 옮기고 하단 영역에는 `닫기`만 남겼다.
   - 확인: 임시 브라우저 페이지에서 실측 — `새 스타일…/편집…/삭제`는 본문에서 높이 20px 한 줄(top 동일), `닫기`는 하단 영역 오른쪽에 높이 32px. `layout-editor` 타입 검사 오류 0, 테스트 841개 통과.


### 2026-12-16 — 3차 전문 에이전트 검증 및 전체 미흡 사항 수정

1. **검증 방식**: 검증 전문 에이전트(`toc-verifier`) 3개 트랙(`packages/layout-element`, `packages/dto`+`packages/layout-editor`, `apps/pdf-gen`+`apps/cts/layout`)을 병렬 투입해 목표 달성 여부, 테스트 정직성, 코드 품질(`RULES.md`), 중복 구현, 엔진-우선주의 준수 여부를 전수 감사.
2. **수정 내역**
   - **Place Gun 1-Undo 단일 커밋화(사용자 요청 반영)**:
     - `packages/layout-element/src/types/edit/place-gun.type.ts`: `TocStoryPlaceContent`에 선택 필드 `tocStyle?: TocStyleDefinition` 추가.
     - `packages/layout-element/src/edit/edit-manager.ts`: `saveTocStyleAndGenerateToc(..., { placement: "place-gun" })`는 장전 시 커밋하지 않고 `tocStyle` 스냅샷을 item에 보관, `_placeTocStory` 배치 시점에 스타일 저장+프레임/스토리/인스턴스 생성을 단일 `_commitDocumentMutation`(1 Undo)으로 수행하도록 변경(ESC/취소 시 잔여 스타일 없음).
     - `packages/layout-element/src/edit/long-doc-edit-commands.test.ts`: `WU-TOC-14d` 추가(장전 시 0 커밋, 배치 시 1 커밋, 복원 시 스타일·인스턴스 일괄 원복).
     - `packages/layout-editor/src/components/layout-editor-toc-undo.integration.test.tsx`: Place Gun 배치 통합 테스트를 1-Undo/1-Redo 검증으로 갱신.
   - **`packages/layout-element` 품질·중복 보완**:
     - `edit-manager.ts`: `generateToc`·`saveTocStyleAndGenerateToc`의 중복 Place Gun 장전 가드를 `_loadTocPlaceGun`으로 통합, `updateToc(tocStyleId?)`의 `_ensureStoryHasTextFrame` 루프를 대상 `ids`로 한정.
     - `toc-engine.ts`: Run-in 루프 `entries[i]` undefined 가드 추가, `canonicalizeTocStyle`에서 기본값 `pageNumberPosition: "after"`·`betweenEntryAndNumber: NORMAL_TAB_CHAR` omit 처리.
     - `place-gun.type.ts`·`toc.type.ts`·`defaults.ts`: 구식 JSDoc 및 계획서 내부 절 번호 주석 현행화.
   - **`packages/layout-editor` 결함·품질 보완**:
     - `toc-dialog.tsx`: `TocStyleManagerDialog`(`스타일 관리…`) 닫힘 시 현재 `selectedStyleId`의 `draft`를 최신 스타일로 재동기화(편집 후 덮어쓰기 방지).
     - `toc-style-form.tsx`: `addStyle` 후 `otherSelection` 초기화(`추가 >>` 비활성화), `setOptionalProp`·`patchEntry`로 optional 속성에 명시적 `undefined` 대입 제거(`exactOptionalPropertyTypes`), `cn()` 사용, 삭제된 `entryStyle` 폴백 라벨(`${missingName} (누락됨)`) 추가.
     - `toc-style-manager-dialog.tsx`: `cn()` 사용. `separator-encoding.ts`: `layout-element/react` import 통일.
     - `PREFLIGHT.md`: 상단 규칙 수(`29→35`) 및 프로파일별 규칙 수(`newspaper 25, dtp 34, web 25`) 현행화.
     - `toc-dialog.test.tsx`·`toc-style-form.test.tsx`·`layout-editor-toc-undo.integration.test.tsx`: `!` non-null 단언 제거 및 회귀 테스트 보강.
   - **`apps/pdf-gen` 품질 보완**:
     - `extract-post-data.ts`: `linkRectsToAnnotations` 파라미터를 공용 구조 타입 `LinkRectGroup[]`으로 일반화.
     - `toc-pdf.test.ts`: `PAGE_WIDTH_MM`/`RIGHT_INDENT_TAB` 상수화 및 `!` non-null 단언 제거.
3. **재검증 결과 (사용자 승인 하에 `layout-element` `dist/` 재빌드 후)**
   - `packages/layout-element`: `tsc --noEmit` 0 에러, `toc-engine.test.ts`+`long-doc-edit-commands.test.ts` 2파일 36/36 통과, `pnpm build` + `check-dist-stamp` OK(`65a0f443c070…`, 337 files). (`verify:engine`은 샌드박스 내 로컬 `tsx` 미설치 및 네트워크 제한으로 미실행.)
   - `packages/layout-editor`: `tsc --noEmit` 0 에러, TOC 관련 4파일(`toc-dialog.test.tsx`, `toc-style-form.test.tsx`, `toc-style-manager-dialog.test.tsx`, `layout-editor-toc-undo.integration.test.tsx`) 16/16 통과.
   - `apps/pdf-gen`: `tsc --noEmit` 0 에러, `toc-pdf.test.ts` 3/3 통과(전체 스위트 중 TOC와 무관한 기존 8개 파일은 `/tmp/opencode` 미존재 환경 이슈).
   - `packages/dto`·`apps/cts/layout`: `tsc --noEmit` 0 에러(`dto` vitest 3파일 32/32 통과).
