# MCP 도구 레퍼런스 및 필드 사전

## 6. 도구 레퍼런스 (빠른 조회)

> **네임스페이스**: 모든 MCP 도구명은 `layout.` 접두어를 가진다(예: 아래 표기의 `fonts.list` = 실제 `layout.fonts.list`).
> 표에서는 간결함을 위해 접두어를 생략한다.

**세션(승인)** — 문서 읽기/쓰기 전에 먼저 수행한다:

| 도구             | 입력       | 반환                                                        |
| ---------------- | ---------- | ----------------------------------------------------------- |
| `session.attach` | layoutUid  | 사람 승인 → `sessionKey`·`scope` (거절 시 `APPROVAL_REJECTED`) |

읽기(`readOnlyHint`) — 문서를 변경하지 않는다:

| 도구               | 입력                              | 반환                                                                                               |
| ------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------- |
| `layouts.list`     | —                                 | lock 중 지면 후보                                                                                  |
| `fonts.list`       | —                                 | 활성 폰트 자원 (코드 읽기 계약, isUse만)                                                           |
| `colors.list`      | —                                 | 활성 색상 자원 (등록 CMYK명)                                                                       |
| `styles.list`      | `styleType?` (`PARAGRAPH`\|`CHARACTER`) | 활성 텍스트 스타일 프리셋 (문단·문자 스타일 구분 포함)                                           |
| `units.get`        | —                                 | 회사 크기 단위 설정 (미설정 시 `defaults` 폴백)                                                    |
| `editions.list`    | mediaUid \| layoutUid (1개 이상)   | 매체 소속 활성 판 코드 목록 (`uid`를 `editionUid` 조건에 사용)                                    |
| `pages.list`       | mediaUid \| layoutUid (1개 이상)   | 매체 소속 활성 면 코드 목록                                                                        |
| `regions.list`     | mediaUid \| layoutUid (1개 이상)   | 매체 소속 활성 지역 코드 목록 (`uid`를 `regionUid` 조건에 사용)                                    |
| `sections.list`    | mediaUid \| layoutUid (1개 이상)   | 매체 소속 활성 섹션 코드 목록                                                                      |
| `sessions.list`    | —                                 | 이 에이전트가 페어링된 세션                                                                        |
| `session.info`     | sessionKey, layoutUid             | revision·pageCount·mode·activePage                                                                 |
| `document.summary` | sessionKey, layoutUid             | `DocumentSummary` (프레임마다 `position` 주의)                                                     |
| `page.get`         | sessionKey, pageId                | `PageData`                                                                                         |
| `frame.get`        | sessionKey, frameId               | `FrameData`                                                                                        |
| `text.get`         | sessionKey, frameId               | 전체 컨텐츠 모델(run 스타일 포함) + 주입 `paragraphStyle`/`textStyle` + 상속 최종 `effectiveParagraphStyle`/`effectiveTextStyle` + `layout` 배치 정보 (재주입은 주입값만 — `effective*` 재주입 금지) |
| `text.charRects`   | sessionKey, frameId, start?, end? | 오프셋 구간(`[start, end)`, 최대 500자) 글자별 mm 좌표(`rect`) + `visible` / `overflowStartOffset` |
| `image.get`        | sessionKey, frameId               | 프레임+이미지 데이터 + `displayRect`                                                               |
| `table.get`        | sessionKey, frameId               | 프레임+테이블 데이터 + `gridResolution`/`rowHeights`/`colWidths`                                   |
| `thread.get`       | sessionKey, frameId               | `ThreadFrameState` (prev/next/isOverset)                                                           |
| `space.scan`       | sessionKey, pageId \| frameId (한 개만) | 빈 영역 스캔 — `{targetId, source, contentRect, occupied, free, largestFree, truncated}`. `free`는 면적 내림차순 최대 24개(지면 절대 mm, 한 변 최소 1mm), `occupied`는 기존 프레임 rect(id·role, 최대 60개) |
| `content.articles` | layoutUid, preset?, conditions?, sortBy?, sortOrder?, page?, limit?, includeContent? | 지면 조건 기사 목록 — `{layout, query{preset, effective, sources}, items, total}`. 기본 preset `layout`(UI 사이드바 기본 필터: `mediaUid`/`pubDate`/`editionUid`/`pageNumber`/`isFixed:false`, `sectionUid`/`regionUid` 생략), 정렬 `page asc`. override: `pubDate`/`pageNumber`/`editionUid`/`regionUid`/`isFixed` (`null`=필터 제거). `isFixed:true`면 날짜/면/판/지역 무시(`sources: ignored:fixed`). 본문은 `contentPreview`(200자)만, `includeContent:true`면 전체 |
| `content.images`   | layoutUid, preset?, conditions?(+`imageType`), sortBy?, sortOrder?, page?, limit? | 지면 조건 이미지 목록 — 기사와 동일 구조 + `imageType` 기본 `"IMAGE"`(`preset` `layout`/`fixed`, `null`로 해제 가능), 바이너리 없음 |

쓰기 — 공통 인자 `sessionKey, layoutUid, baseRevision, idempotencyKey, intent`:

| 도구                          | 대상 인자                                                                                                                                                                                                                                   | 결과                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `frame.move`                  | `id, left, top`                                                                                                                                                                                                                             | `ApplyResult`         |
| `frame.resize`                | `id, width, height`                                                                                                                                                                                                                         | 〃                    |
| `frame.setProps`              | `id, role?, visible?, lock?, zIndex?, rotation?, backgroundColor?, backgroundOpacity?, border*Width?, borderColor?, borderStyle?, padding*?, convertPosition?('static'\|'absolute' — 렌더링된 비-락업 프레임만, 좌표 단위계가 함께 변환됨)` | 〃                    |
| `frame.reorder`               | `frameIds[], parentId, anchor{frameId, position}`                                                                                                                                                                                           | 〃 — id 기반 z 재정렬 |
| `frame.crossPage`             | `frameIds[], crossPageCount?, crossPageDestWidth?, crossPageDestWidthMm?, placement?`                                                                                                                                                       | 〃 — 면 걸침          |
| `frame.create`                | `parentId, type, rect, position?, role?, zIndex?, content?`                                                                                                                                                                                 | 〃 + `createdIds`     |
| `frame.delete`                | `id` (사람 승인)                                                                                                                                                                                                                            | 〃 + `deletedIds`     |
| `page.add`                    | `count?(1..100), position?('after-active'\|'before-active'\|'start'\|'end'), anchorPageId?, pageNumber?(첫 면 explicit), masterId?, sectionName?, styleName?`                                                                                                                                              | 〃 + `createdIds`     |
| `page.setProps`               | `id, width?, height?, columns?, gap?, padding*, pageNumber?, pageStart?, spreadPages?`                                                                                                                                                      | 〃                    |
| `text.replace` / `text.style` | `id, content` (`content`는 문자열 또는 `{ content, characterStyleName?, textInlineStyle? }` 배열)                                                                                                                                      | 〃                    |
| `text.setProps`               | `id, column?, gap?` (프레임 내부 단 그리드 — `PageData.columns`/`gap`과 동일 형식, column·gap 중 하나 이상 필수)                                                                                                                            | 〃                    |
| `image.setProps`              | `id, x?, y?, width?, height?, dpi?, url?, zIndex?, textWrapMode?, textWrapOffset?, objectFit?`                                                                                                                                              | 〃                    |
| `table.edit`                  | `id, edit{kind, ...}` — kind: `row.insert`·`row.delete`·`column.insert`·`column.delete`(index 기반) / `cell.merge`(cellIds)·`cell.unmerge`(cellId)·`cell.setContent`(cellId, content)                                                          | 〃                    |
| `thread.link`                 | `sourceId, targetId, position?, force?`                                                                                                                                                                                                     | 〃                    |
| `thread.unlink`               | `frameIds[]`                                                                                                                                                                                                                                | 〃                    |
| `thread.split`                | `id, at('before'\|'after')`                                                                                                                                                                                                                 | 〃                    |
| `lockup.create`               | `frameIds[]` (≥2)                                                                                                                                                                                                                           | 〃                    |
| `lockup.disband`              | `lockupId?` 또는 `frameIds[]`                                                                                                                                                                                                               | 〃                    |
| `batch.apply`                 | `ops[]`                                                                                                                                                                                                                                     | 〃                    |
| `placeGun.place`              | `targetFrameId, articleUid \| imageUid`(정확히 하나), `requireRole?`(기본 true), `overwrite?`(기본 false), `allowDuplicate?`(기본 false), `enforceConditions?`(기본 true) | 〃 — UID만 전송. 클라가 fetch·조건 검증 후 Place Gun 주입. role 없거나 fallback이면 `ROLE_REQUIRED`(`details:{mode,missingRoles}`), 기존 콘텐츠 충돌 시 `CONTENT_CONFLICT`(`details:{reason,targetFrameId,...}`), 조건 불일치 시 `CONTENT_CONDITION_MISMATCH`(`details:{expected,actual}`). group 모드는 title+body(기사)·image+caption(이미지)를 함께 주입한다. `requireRole:false`면 role 없는 프레임에도 fallback 주입이 가능하나 **비권장** — 함께-주입 없이 기사는 본문만, 이미지는 사진·캡션 중 프레임 유형에 맞는 하나만 들어간다. 프로토콜 editing-guide §4.9, 그린필드 레시피 design-guide §4 |
| `undo`                        | `historyId?`                                                                                                                                                                                                                                | revision·historyId    |

`ApplyResult = { revision, historyId, appliedOps, inverseOps, warnings, createdIds, deletedIds }`

### 6.1 콘텐츠 조회 조건 모델

| preset | 기본 조건 |
|---|---|
| `layout` (기본) | UI 사이드바 기본 필터: `mediaUid`·`pubDate`·`editionUid`·`pageNumber`·`isFixed:false` (이미지는 `imageType:"IMAGE"` 포함, `sectionUid`/`regionUid` 생략) |
| `media` | `mediaUid`만 |
| `fixed` | `mediaUid` + `isFixed:true` (이미지는 `imageType:"IMAGE"` 포함, 날짜/면/판/지역 필터 없음) |

- `mediaUid`는 **지면 값으로 고정** — override 불가.
- override 가능: `pubDate`, `pageNumber`, `editionUid`, `regionUid`, `isFixed` (이미지는 `imageType` 추가).
- override 불가(폼 필드/검색): `sectionUid`, `deptUid`, `search`, `isLock`, `baseCode`.
- `sources` 값: `layout` · `preset` · `override` · `removed` · `omitted` · `ignored:fixed` — 어떤 조건이 실제로 적용됐는지 응답에 그대로 나온다.

## 7. 필드 사전

- **role**: `group-article` `body` `image` `title` `caption` `group-image` `header` `ad` `none`
- **position**: `static`(left=단 인덱스, width=단 개수, height=줄 수, top=mm) / `absolute`(전부 mm)
- **textWrapMode**: `contour` / `bounding-box` / `none`(금지)
- **objectFit**: `cover` / `fill` / `contain` / `none`(수동 rect)
- **zIndex 밴드**: 0~90000 사용 가능 · ad=91000, header=91001 예약 · 90001~99999 금지
- **단위**: mm 기본 · Q/H=0.25mm · Em=fontSize · U=fontSize/32 · pt→Q ×1.411
- **ThreadFrameState**: `storyId, index, prevId, nextId, isHead, isTail, isOverset(tail만), totalFrames`
- **색상 이름**: `backgroundColor`·`borderColor`·표 보더 색은 **`colors.list`의 등록명(CMYK)만** 사용 —
  등록되지 않은 이름/CSS 색상은 기본색으로 폴백된다.
- **글꼴 이름**: `textStyle`의 글꼴은 **`fonts.list`의 활성 폰트만** 사용한다.
- **텍스트 수정 권한**: 기사 문자열은 **사용자 명시 요청 시에만** 변경한다. 레이아웃·스타일·
  오버셋 해소 작업에서는 원문을 보존하며, 요청 범위 밖 문자열은 그대로 둔다.
  `text.replace`/`text.style`/`table.edit`(`cell.setContent`) 모두 동일 규칙이다.
  단, **새로 만드는 구성 요소**(부제·캡션 등 새 프레임)의 문구 생성은 별개다 — 작성은
  자율이나 **적용 전 사람 승인**(제안 문구 확인)이 필요하다 (design-guide §4,
  editing-guide §3.2 권한 매트릭스).
- **visible=false**: 데이터·인쇄·오버랩·스레딩에서 제외. 임시 숨김으로 레이아웃 조정에
  쓰지 말 것(사람이 복원해야 한다).

## 8. 자주 하는 실수 (전부 금지)

1. static 프레임에 mm로 `move`/`resize` — 단 인덱스·줄 수 단위를 확인하라.
2. summary의 `x/w/h`를 무조건 mm로 해석 — `position` 필드를 봐라.
3. `header`/`ad` 프레임 이동·크기·role 변경·삭제.
4. `lock` 프레임 변경.
5. `textWrapMode: 'none'`으로 이미지가 텍스트를 가리게 배치.
6. `text.replace`로 기사 문자열을 자의적으로 수정(사용자 명시 요청 없는 텍스트 변경 금지 위반).
7. 여러 도구 호출로 하나의 논리 편집(undo 분산) — `batch.apply`를 써라.
8. 광고/면머리 위로 텍스트 흐름 배치.
9. 오버셋 해소를 위해 원문 축약·프레임 삭제로 "해결".
10. 저장 시도 — 저장 도구는 없다.
11. `styles.list`/`colors.list`/`units.get` 확인 없이 스타일·색상·수치를 발명해서 주입.
12. 제목·부제·캡션 등 신규 문구를 **사람 승인 없이** 프레임에 적용(design-guide §4 위반) — 작성은 자유, 적용은 승인 후.
13. role 확인 없이 role 없는 프레임에 `placeGun.place` 호출 — **먼저 사람에게 role 설정을 권유**한다. `ROLE_REQUIRED`가 오면 role 보완(`frame.setProps { role }` / role 포함 `frame.create`)을 제안하고, 사람이 그대로 배치를 명시적으로 원할 때만 `requireRole: false`로 fallback 주입한다(비권장 — 함께-주입 없이 본문·사진만 들어간다). 그룹 배치 시 내부 role 프레임을 대상으로 하는 편이 role 검증이 명확하다(그룹 프레임 자체도 엔진은 허용).
14. 기존 콘텐츠가 있는 프레임을 의도 없이 `overwrite:true`로 덮어쓰기, 또는 같은 소스를 중복 배치(`allowDuplicate`). `CONTENT_CONFLICT`를 무시하지 말고 의도를 확인한다.
15. 같은 `batch.apply`에서 만든 프레임을 `parentId`/`targetFrameId`로 참조 — 부모·배치 대상은 **이미 존재하는 id**만 참조할 수 있다(preflight가 현재 문서 기준으로 resolve). 그룹 틀을 먼저 만들고 응답 `createdIds`로 내부 프레임을 만든다(design-guide §4).
16. `contentUid` 없는 **수동 텍스트 프레임**에 `placeGun.place` — `CONTENT_CONFLICT` 차단은 Place Gun이 찍은 `contentUid` 기준이라 수동 내용은 차단되지 않는다. 배치 전 `text.get`/`image.get`으로 프레임이 비었는지 확인한다(editing-guide §4.9).
