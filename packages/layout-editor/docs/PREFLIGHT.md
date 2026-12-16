# @publix/layout-editor — 프리플라이트 엔진 및 검수 패널 (PREFLIGHT)

지면 저장·출력 전 인쇄 사고를 사전 차단하기 위한 **플러그형 35규칙 프리플라이트 엔진**과
사이드바 **`검수` 패널**의 설계 참조. 신문(CTS)·일반 DTP·웹/디지털 3대 프로파일을 내장하며,
`pages` 출력 모드에서는 재단선(TrimBox)·도련(Bleed)·면 간 거터/경계에 걸린 글자를 **글자 단위**로 검출한다.

> 구 루트 계획서 `docs/PREFLIGHT_IMPLEMENTATION_PLAN.md`는 구현 완료 후 본 문서로 흡수·제거되었다.

---

## 1. 핵심 불변식

1. **`packages/layout-element` 무수정** — 엔진은 의존으로만 소비하고 `layout-element/react` 공개 API만 재사용한다.
2. **Engine-Truth Only (근사 금지)** — 넘침·글자 잘림·유효 DPI·회전 경계 판정은
   `TextFrameEngine.drawList.chars`·`ImageEngine.displayRect`·`FrameEngine.absTransformS`+`rotatedAabb()`·
   `TextFrameEngine.hasOverflow` 등 실제 조판·기하 산출물을 단일 소스로 소비한다. 프레임 직사각형
   (`frame.left`/`frame.width`) 단순 비교는 금지한다.
3. **플러그형 규칙 레지스트리** — 각 검사는 `PreflightRuleDefinition` 객체이며, 규칙 추가·제거·프로파일 on/off·
   `additionalRules`/`disabledRuleIds`/`enabledRuleIds`로 엔진 코어 수정 없이 확장한다.
4. **가상화(parked)·헤드리스 호환** — 라이브 `DocumentEngine`이 `!dirty`이고 페이지 수가 일치하면 재사용하고,
   아니면 `DocumentEngine.create`+`PageEngine.create`로 독립 트리를 구축한다(라이브 엔진 변이 없음).
5. **3대 표준 프로파일 내장** — newspaper(150 DPI / 240% TAC / 6pt) · dtp(300 DPI / 300% TAC / 5pt) · web(72 DPI).
6. **사이드바 패널 레지스트리·상태 지속화** — `BUILTIN_PANELS`의 `{ key:'preflight', label:'검수' }`,
   패널 상태는 `useEditorPanelState<PreflightPanelPersistedState>('preflight')`로 `EditorMetadata.panelStates.preflight`에 저장·복원.
7. **이슈 클릭 원자적 내비게이션** — 마스터 모드 복귀 → `ensureSpreadMounted` → `focusPage` →
   `selectLayoutExclusive`(잠금 프레임은 `selectPreflightIssueTarget`이 선택 가능 조상으로 폴백) →
   선택된 프레임을 `scrollIntoView({ block:'nearest', inline:'nearest' })`로 노출(이미 보이면 스크롤 없음,
   안 보이면 프레임 위치로 최소 스크롤). 프레임이 없는 페이지 레벨 이슈는 `revealPage`로 페이지 스크롤.

---

## 2. 디렉터리 구조

```
src/lib/preflight/
├── index.ts                  # 배럴 (types·profiles·context·runner·rules)
├── preflight-types.ts        # RuleId·Severity·Profile·Issue·Context·RuleDefinition·Report
├── preflight-profiles.ts     # NEWSPAPER/DTP/WEB 프로파일 + 임계값 상수·머지 헬퍼
├── preflight-context.ts      # 평가 컨텍스트 빌더 + extractFrameCharacterBoxes/formatPreflightTargetLabel
├── preflight-runner.ts       # runPreflight / resolveActivePreflightRules
└── rules/
    ├── index.ts              # DEFAULT_PREFLIGHT_RULES(35종) + PREFLIGHT_RULES_BY_ID
    ├── content-guards.ts     # isTextFrameChild/isImageChild/isTableChild 공용 타입 가드
    ├── text-rules.ts         # A. 텍스트·조판 8종
    ├── image-rules.ts        # B. 이미지·표 7종
    ├── color-rules.ts        # C. 색상·잉크 5종
    ├── page-layout-rules.ts  # D. 페이지·도련·레이아웃 5종
    └── document-reference-rules.ts  # E. 문서·참조 4종
```

패널 UI는 `src/components/pane/preflight-pane.tsx`(+`preflight-pane.test.tsx`)다.

---

## 3. 공개 API

### `runPreflight(documentData, options?) → PreflightReport`

```ts
const report = runPreflight(pageData, {
  profileId: 'dtp',                       // 'newspaper' | 'dtp' | 'web' (기본 'dtp')
  thresholds: { minEffectiveDpi: 250 },   // 부분 임계값 오버라이드
  additionalRules: [customRule],          // 기본 35종에 합류
  disabledRuleIds: ['text-faux-bold-italic'],
  liveDocumentEngine,                     // 라이브 엔진 재사용(재구축 비용 절감)
  registeredFontFamilies, registeredColors, failedImageUrls,
});
```

- `PreflightIssue` — `{ id, ruleId, category, severity, title, message, pageId, pageNumber, frameId, selectableFrameId, contentId?, targetLabel?, details? }`. `id`는 결정론적 키(`${ruleId}:${pageId}:${frameId}:${subKey}`).
- `PreflightReport` — `{ profileId, timestamp, evaluatedRuleCount, issues, counts{error,warning,info,total}, passed }`. `passed = counts.error === 0`, 이슈는 `error → warning → info` → 페이지 번호 → ruleId 순 정렬.

### `PreflightRuleDefinition`

```ts
{ id, category, title, description, defaultSeverity, profiles, evaluate(ctx) }
```

`PreflightEvaluationContext`는 규칙에 불변으로 주입되며, 사전 인덱스(`stylesByName`·`storyByTextFrameId`)와
`pages`/`frames`(중첩·표 셀·마스터 투영 포함)를 포함한다.

---

## 4. 프로파일·임계값

| 임계값 | newspaper | dtp | web |
| --- | --- | --- | --- |
| `label` | 신문 출력 | 일반 DTP | 웹 / 디지털 |
| `minEffectiveDpi` / `criticalEffectiveDpi` | 150 / 72 | 300 / 100 | 72 / 36 |
| `maxTacPct` | 240 | 300 | 400 |
| `minFontSizeMm` | 6pt ≈ 2.117 | 5pt ≈ 1.764 | 4pt ≈ 1.411 |
| `minStrokeWidthMm` | 0.1 | 0.25pt ≈ 0.088 | 0.02 |
| `richBlackMaxFontSizeMm` | 12pt ≈ 4.233 | 12pt ≈ 4.233 | 0 (비활성) |
| `minSafeMarginMm` / `bleedEdgeProximityMm` | 3 / 1.5 | 3 / 1.5 | 0 / 0 |
| `maxAspectDistortionPct` / `maxImageScalePct` | 5 / 200 | 5 / 200 | 5 / 250 |
| `trimClipEpsilonMm` / `columnGridSnapToleranceMm` | 0.05 / 0.5 | 0.05 / 0.5 | 0.05 / 0.5 |

규칙 활성 프로파일 수: newspaper **25**, dtp **34**, web **25**.

---

## 5. 35개 규칙

| # | Rule ID | 카테고리 | 심각도 | 프로파일 | 검출 내용 |
| --- | --- | --- | --- | --- | --- |
| 1 | `text-overset` | text | error | 전부 | 단일/스레드 tail 텍스트 넘침(`hasOverflow`) |
| 2 | `text-clipped-pages-mode` | text | error | 전부 | `pages` 모드 글자 단위 재단선·면 경계 잘림 |
| 3 | `text-clipped-spreads-mode` | text | error | 전부 | `spreads` 모드 스프레드 외곽 잘림(내부 접힘 허용) |
| 4 | `text-missing-font` | text | error | 전부 | 미등록 fontFamily(텍스트/문단/인라인/스토리/명명 스타일) |
| 5 | `text-faux-bold-italic` | text | warning | newspaper·dtp | 합성 굵게(`fontWeight>400`)·기울임(`italic`) |
| 6 | `text-small-font-size` | text | warning | 전부 | `minFontSizeMm` 미만 글자 |
| 7 | `text-unresolved-variable` | text | warning | 전부 | 미지원 `{{var}}` 또는 빈 `{{sectionName}}` |
| 8 | `text-empty-frame` | text | info | 전부 | 내용·배경·테두리 없는 빈 텍스트 프레임 |
| 9 | `image-missing-source` | image | error | 전부 | url 누락·로드 실패·원본 치수 불량 |
| 10 | `image-low-effective-dpi` | image | warning/error | 전부 | 유효 DPI가 임계값/치명 하한 미달 |
| 11 | `image-aspect-ratio-distortion` | image | warning | 전부 | 가로·세로 배율 불일치(`objectFit:fill` 등) |
| 12 | `image-extreme-upscaling` | image | warning | 전부 | 원본 대비 과확대(`maxScalePct` 초과) |
| 13 | `frame-empty-container` | image | info | 전부 | 자식·배경·테두리 없는 빈 컨테이너 |
| 14 | `table-cell-issue` | image | warning | 전부 | 셀 텍스트 넘침·비정상 행/셀 크기 |
| 15 | `table-overset` | image | warning | 전부 | `natural` 모드 표 높이 초과·`TableStory` 미배치 행 존재 |
| 16 | `color-missing-swatch` | color | error | 전부 | 미등록 색상 키/`default`(배경·테두리·텍스트·표·대각선) |
| 17 | `color-high-tac` | color | warning | newspaper·dtp | CMYK 총 잉크량(`C+M+Y+K`) 초과 |
| 18 | `color-rich-black-small-text` | color | warning | newspaper·dtp | 소형 글자에 4도 검정(다중 채널 암색) |
| 19 | `color-hairline-stroke` | color | warning | newspaper·dtp | `minStrokeWidthMm` 미만 테두리/표 보더/셀 대각선 |
| 20 | `color-rgb-direct-value` | color | warning | newspaper·dtp | `#hex`/`rgb()`/`hsl()` 직접 색상 |
| 21 | `layout-insufficient-bleed` | page-layout | warning | dtp | 재단선 접근 배경·이미지의 도련 연장 미달 |
| 22 | `layout-safe-margin-violation` | page-layout | warning | dtp | 본문 텍스트 안전 여백 침범 |
| 23 | `layout-pasteboard-object` | page-layout | warning | 전부 | 페이지·도련 바깥 대지로 완전 이탈한 객체 |
| 24 | `layout-hidden-or-locked-unfinished` | page-layout | info | 전부 | 숨김 프레임·잠금된 빈 프레임 |
| 25 | `layout-newspaper-column-grid-mismatch` | page-layout | warning | newspaper | 단 그리드 이탈(가로/세로)·미정렬·광고 겹침 |
| 26 | `ref-dangling-style` | document-reference | error | 전부 | 깨진/순환 문단·문자 스타일 참조(`basedOn`) 및 `nextStyle` 누락 |
| 27 | `ref-dangling-master` | document-reference | error | 전부 | 깨진/순환 마스터 페이지 참조 |
| 28 | `doc-mixed-page-sizes` | document-reference | info | dtp | 문서 내 페이지 규격·방향 혼재 |
| 29 | `doc-page-number-anomaly` | document-reference | warning | dtp | 페이지 번호 중복·누락(Gap) |
| 30 | `cross-ref-unresolved` | document-reference | error | dtp·web | 미해결 상호 참조(대상 문단/앵커 부재) |
| 31 | `cross-ref-out-of-date` | document-reference | warning | dtp·web | 갱신 필요 상호 참조 |
| 32 | `toc-out-of-date` | document-reference | warning | dtp·web | 목차 소스해시 불일치 |
| 33 | `toc-style-missing` | document-reference | warning | dtp·web | 생성된 목차의 스타일 정의 삭제(자동 갱신 불가) |
| 34 | `index-out-of-date` | document-reference | warning | dtp·web | 색인 스토리 내용 불일치 |
| 35 | `footnote-overset` | document-reference | warning | dtp·web | 미정의/미배치 각주·체인 회수 실패 분할 잔여·미주 프레임 부재 |

> **`ref-dangling-style` — `nextStyle` 확장** (`document-reference-rules.ts` `refDanglingStyleRule`): `style.type !== 'character' && style.nextStyle`인데 `nextStyle`이 유효 문단 스타일 이름이 아니면 `ref-dangling-style:nextStyle:doc:${style.name}` 이슈를 방출한다. **순환 검사는 의도적으로 하지 않는다**(`질문` ↔ `답변` 상호 순환이 유효한 실무 패턴). `ListStyleConfig.listName`은 미등록 시에도 기본 연속 규칙(`continueAcrossStories: true`, `continueAcrossPages: true`)으로 동작하므로 dangling 에러가 아니다(필요 시 별도 정보성 체크 제외).

---

## 6. 핵심 수학 명세

### 6.1 글자 `S → P` 공간 변환 (`extractFrameCharacterBoxes`)

`TextFrameEngine.drawList.chars`의 각 글자 `cmd`는 `lineLeftMm`/`charOffsetMm`/`lineTopMm`/`widthMm`/`fontSizeMm`/`lineMaxFontSizeMm`를 가진다. 소유 프레임 `contentAbsRect` + `absTransformS` 기준:

```ts
verticalOffsetMm = cmd.lineMaxFontSizeMm - cmd.fontSizeMm;
charSRect = {
  absLeft: contentRect.absLeft + cmd.lineLeftMm + cmd.charOffsetMm,
  absTop: contentRect.absTop + cmd.lineTopMm + verticalOffsetMm,
  absWidth: cmd.widthMm,
  absHeight: cmd.fontSizeMm,
};
charPAabb = isTranslationOnly(absTransformS) ? charSRect : rotatedAabb(absTransformS, charSRect);
```

회전된 볼록 사각형이 축정렬 `TrimBox`에 완전 포함될 필요충분조건은 `rotatedAabb`의 최솟값/최댓값이
`TrimBox`에 포함되는 것과 동치다.

### 6.2 `pages` 모드 잘림 판정 (`text-clipped-pages-mode`)

- 비걸침 프레임: 소유 면 `TrimBox = [0, 0, width, height]`.
- 걸침 프레임: `crossPageResolution.pageIndices[j]`·`offsets[j]`로 각 관여 면 `TrimBox_j = [offsetX, 0, offsetX + width, height]`.
- 한 글자가 안전할 필요충분조건(허용 오차 `eps = trimClipEpsilonMm`): 어느 단일 `TrimBox`에 대해
  `minX >= left-eps && maxX <= right+eps && minY >= top-eps && maxY <= bottom+eps`를 만족하는 `box`가 존재.
- 미포함 글자 중, 걸침 스팬의 전체 외곽(`firstLeft..lastRight`, `0..maxBottom`) 안에 있으면 **`seamClipped`**
  (면 간 분할 재단선/도련 거터), 그 외는 **`outerClipped`**(외곽 재단선 바깥).

### 6.3 `spreads` 모드 외곽 판정 (`text-clipped-spreads-mode`)

스프레드 행의 `firstPeer.leftMm`·`lastPeer`·`max(heightMm)`로 `SpreadTrimBox`를 구성하고, 내부 접힘 경계 통과는
허용하되 스프레드 외곽 4변을 벗어나는 글자만 검출한다.

### 6.4 유효 출력 해상도 (`image-low-effective-dpi` 등)

```ts
baseDpi = dpi > 0 ? dpi : DEFAULT_IMAGE_DPI;      // 엔진 상수(72) — Engine-Truth
scaleX = display.absWidth / originalWidth;
scaleY = display.absHeight / originalHeight;
effectiveDpiX = baseDpi / scaleX;  effectiveDpiY = baseDpi / scaleY;
effectiveDpi = Math.min(effectiveDpiX, effectiveDpiY);
aspectDistortionPct = |scaleX - scaleY| / max(scaleX, scaleY) * 100;
maxScalePct = max(scaleX, scaleY) * 100;
```

`effectiveDpi < criticalEffectiveDpi` → `error`, `< minEffectiveDpi` → `warning`.

### 6.5 CMYK 총 잉크량·4도 검정 (`color-high-tac`/`color-rich-black-small-text`)

```ts
tacPct = (c + m + y + k) / 255 * 100;
isRichBlack = (k >= 178 && c + m + y >= 26) || (c >= 178 && m >= 178 && y >= 178);
```

---

## 7. 패널 UI·호스트 계약

- **`PreflightPane`** (`src/components/pane/preflight-pane.tsx`):
  - **프로파일 선택** — 신문 피처(`features.pages === false`)는 `신문 출력`만(선택기 숨김), DTP 피처는
    `일반 DTP`·`웹 / 디지털`만 노출(신문출력 제외). 노출 목록 밖 프로파일은 자동 클램프.
  - **자동 검사 토글(`자동`)** — 켜면 `검사 실행`/`재검사` 버튼 비활성화, 마지막 편집(사용자 입력·MCP) 후
    **3초 유휴** 디바운스(`AUTO_PREFLIGHT_DEBOUNCE_MS = 3000`)로 자동 `runPreflight`. 시행 후 편집이 없으면
    대기(재발화 없음). InDesign Live Preflight는 실시간에 가깝지만 전량 재검사로 성능 저하가 문서화되어 있어,
    전량 29규칙 재실행 엔진은 더 긴 유휴를 둔다.
  - **최하단 시각** — 최종 검사 시각(`월/일 시:분:초`, `formatPreflightTimestamp`) 표시.
  - 문서 변경 시 `문서 변경됨 · 재검사 필요` 배지, 심각도(전체/오류/경고/정보)·카테고리 필터,
    이슈 행(`data-testid="preflight-issue-item"` + `data-issue-id={issue.id}`) 클릭 시 `onSelectIssue` 호출.
- **`PreflightHostProps`** — `{ activePageId?, editorRole?, onSelectIssue? }`. `LayoutEditor`가
  `handlePreflightSelectIssue`(`useCallback`)를 주입해 내비게이션을 수행한다.
- **패널 마운트 유지** — `EditorSidebar`의 preflight `TabsContent`에 `keepMounted`를 적용해
  사이드바 탭 전환(포커스 이탈·복귀)에도 검사 결과·필터 상태가 유지된다.
- **호스트 조립** — `apps/cts/layout` `buildEditorPanels(role)`: `ad` 역할은 `['page','ad']`, 그 외는
  `['page','frame','preflight','article','image','pattern','ad']` (상세는 [`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md)).

---

## 8. 검증

- `pnpm --filter @publix/layout-editor tsc --noEmit` · `pnpm --filter @publix/cts-layout tsc --noEmit`
- `pnpm --filter @publix/layout-editor vitest run` — `preflight-runner.test.ts`, `rules/*.test.ts`(5파일),
  `preflight-pane.test.tsx`, `panel-registry.test.ts` 포함.
- `apps/cts/layout` `panel-registrations.test.ts`.

핵심 테스트는 실제 `DocumentData`를 엔진에 태워 렌더 좌표(`drawList.chars`·`displayRect`·`rotatedAabb`)를
계산한 뒤 경계값/음성 케이스(패딩만 나간 오탐 0건, 45° 회전·거터 잘림, spreads 내부 접힘 허용, 150 DPI의
신문 통과 vs DTP 경고 등)를 검증한다.
