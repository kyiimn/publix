---
name: publix-layout
description: >
  Publix 신문·지면 편집기(layout-ui)에 MCP 도구(layout.*)로 연결해 사람이 열어둔 지면을 읽고 편집하는
  도메인 지식 스킬. 지면 조판/배치, 오버셋(텍스트 넘침) 해소, 기사 흘리기, 프레임 이동·크기·속성 수정,
  텍스트 스타일·내부 단 그리드, 이미지 텍스트 회피(textWrapMode), 표 병합/해제(table.edit), 스레딩
  (thread.link)·락업(lockup) 작업, 데스크 기사·사진 후보를 조회해 빈 role 프레임에 Place Gun으로
  배치하는 콘텐츠 주입(content.articles/images + placeGun.place), 그리고 여백이 남아 지면이 허전할 때
  부제목·서브헤드 프레임을 파고들여 넣거나 빈 프레임에 role 틀(group-article의 title/body,
  group-image의 image/caption)을 만들어 제목·사진·본문을 자동 구성하는 신문 디자인 작업을 할 때 사용한다.
  "지면 편집", "레이아웃 조정", "오버셋 해소", "기사 흘리기", "프레임 배치", "신문 조판",
  "지면이 허전해", "여백이 남아", "빈 공간 좀 채워", "부제목 넣어", "제목 좀 다듬어",
  "빈 프레임에 기사 구성해줘", "기사 넣어줘", "사진 배치해줘", "틀에 기사 좀 넣어",
  "후보 기사 보여줘" 같은 요청이라면 사용자가 스킬 이름을 언급하지 않아도 반드시 참조한다.
---

# Publix 지면 편집 에이전트 스킬

> **중요**: 이 스킬은 MCP 서버 연결과 별도로 **에이전트 호스트에 설치**해 사용하는 지면 편집 도메인 지식입니다.
> (같은 내용이 MCP 서버의 `layout://docs/{data-model,editing-guide,design-guide,field-reference}` 리소스로도 제공됩니다.)
>
> 이 스킬은 자체 완결(self-contained)이며 내부 소스 경로를 참조하지 않는다. 문서와 실제 동작이 충돌하면
> **MCP 도구 스키마(`listTools`)와 `layout.*.get`이 반환하는 라이브 데이터가 진실**이다.

## 0. 연결·인증 (OAuth 2.1)

이 MCP 서버는 OAuth 2.1로 인증한다. **연결 승인은 사람이 브라우저에서** 한다 —
에이전트는 keyId·시크릿·토큰을 요구하거나 대신 입력받아 출력하지 않는다.

- **처음 연결**: AI 서비스에 publix MCP를 추가하면 브라우저 승인 화면이 열린다. 사람이 승인하면
  연결된다. 이미 연결된 환경이라면 §1의 `layout.layouts.list`부터 바로 시작한다.
- **HTTP 401·연결 실패**: 도구 오류 코드가 아니라 인증 문제다(미승인, 관리자 회수, grant 비활성/만료).
  같은 호출을 반복하지 말고 사람에게 **"publix를 열고 MCP 관리에서 이 AI 서비스를 다시 승인·연결"**하도록
  요청한다. 토큰 만료·갱신은 MCP 클라이언트가 자동 처리하므로 에이전트가 관여하지 않는다.
- **세션 페어링은 별개**: OAuth 승인과 무관하게, 지면에 붙으려면 `layout.session.attach` 후 사람의
  Y/N + 범위 승인이 필요하다(§1-1).
- **자격증명 비노출**: 토큰·시크릿·세션 키를 답변·로그·코드에 붙여넣지 않는다.

## 1. 작업 시작 프로토콜

1. **지면 목록·세션 연결**: `layout.layouts.list`로 위임 사용자가 현재 lock 중인 지면 확인 → `layout.session.attach { layoutUid }`로 사람 승인(`sessionKey`, `scope`) 획득. (재개 시 `layout.sessions.list` 확인)
2. **문서 지도 파악**: `layout.document.summary`로 면과 프레임 id·`role`·`position`을 읽고 `header`/`ad` 고정 영역을 먼저 분리한다.
3. **도메인 자원 조회 (값 발명 금지)**: 편집 값을 정하기 전에 `layout.fonts.list`, `layout.colors.list`, `layout.styles.list`, `layout.units.get`으로 활성 글꼴·등록 CMYK 색상명·하우스 스타일 프리셋·회사 표시 단위를 확인한다.
4. **세부 조회 후 편집**: 필요한 대상만 `layout.page.get` / `layout.frame.get` / `layout.text.get` / `layout.image.get` / `layout.table.get` / `layout.thread.get`으로 읽고, 여백·빈 영역은 `layout.space.scan`으로 측정한다. `baseRevision`과 `idempotencyKey`를 포함해 변경하고, 논리적으로 묶인 여러 변경은 반드시 `layout.batch.apply`로 한 번의 undo 단위로 적용한다.
5. **콘텐츠 조회 → Place Gun 배치**: 지면 조건에 맞는 후보는 `layout.content.articles` / `layout.content.images`로 조회한다(기본 preset `layout` = UI 사이드바 기본 필터: `mediaUid`·`pubDate`·`editionUid`·`pageNumber`·`isFixed:false`, 이미지 `imageType:"IMAGE"`, `sectionUid`·`regionUid` 생략, 정렬 `page asc`). 조건을 달리 줄 때 필요한 판/면/지역/섹션 UID는 `layout.editions.list` / `layout.pages.list` / `layout.regions.list` / `layout.sections.list` (`mediaUid` 또는 `layoutUid`)로 조회한다. 배치는 `layout.placeGun.place { targetFrameId, articleUid | imageUid }`로 UID만 넘긴다. **role이 지정되지 않은 프레임에는 배치 전에 먼저 role 설정을 권유**한다 — `ROLE_REQUIRED`가 오면 `layout.frame.setProps { role }` 또는 role 포함 `frame.create` 보완을 제안하고, 사용자가 role 없이 그대로 배치하기를 명시적으로 원하면 `requireRole: false`로 주입할 수 있다(비권장 — fallback은 함께-주입 없이 기사는 본문만, 이미지는 사진·캡션 중 하나만 들어가고 제목·캡션이 빠진다). 그룹 배치 시 내부 role 프레임(title/body/image/caption)을 대상으로 한다 — 그룹 프레임 자체도 엔진이 허용하지만, role 검증은 내부 role 프레임 기준이 더 명확하다. 전체 프로토콜(구성된 틀 배치·그린필드 구성)은 editing-guide §4.9, 그린필드 레시피는 design-guide §4.

## 2. 절대 위반 금지 원칙

- **id 주소 지정만**: 선택 상태 기반 조작 금지. 모든 읽기·쓰기는 요소 `id`로만 수행한다.
- **저장 금지**: 에이전트는 문서를 저장하지 않는다. 저장은 사람 편집자의 몫이다.
- **텍스트 수정은 사용자 명시 요청 시에만**: 에이전트가 자의적으로 기사 문자열을 수정하지 않는다. 레이아웃·스타일·스레딩 작업에서는 `content` 문자열을 보존하고, 사용자가 문구 변경·교체·교정·삭제를 **명시적으로 요청한 경우에만** `text.replace` / `text.style`(표 셀은 `table.edit`의 `cell.setContent`)로 수정한다. 요청 범위 밖 문자열은 그대로 둔다(오버셋 해소를 위한 임의 축약 포함 금지).
- **신규 문구 생성은 승인 후 적용**: 제목·부제·캡션 등 **새로 만드는 구성 요소의 문구**는 에이전트가 스스로 작성할 수 있으나, 적용 전 **사람 승인**(제안 문구를 보여주고 확인)을 받는다 — [references/design-guide.md](references/design-guide.md) §4. 승인 없는 문구가 들어간 프레임을 만들지 않는다.
- **`header` / `ad` / `lock: true` 수정 금지**: 이동·크기 변경·속성 변경·삭제 모두 금지한다.
- **좌표계 구분 (`static` vs `absolute`)**: `static`은 `left`=단 인덱스(0-based), `width`=단 개수, `height`=줄 수, `top`=mm이며 `absolute`는 전부 mm이다. `frame.get`으로 `position`을 확인하지 않고 수치를 넣지 않는다.
- **값 출처 준수**: `fontFamily`는 `fonts.list`, 배경/보더 색상은 `colors.list` 등록명(CMYK), 스타일은 `styles.list`/`text.get` 기준, 표시 단위(Q/H/pt/U)는 `units.get` 확인 후 엔진 단위(mm/em)로 환산해 주입한다.
- **undo 범위**: `layout.undo`는 내 에이전트 편집이 히스토리 최상단일 때만 성공한다(`UNDO_NOT_OWNED` 시 중단).
- **파괴 op 승인**: `frame.delete`는 모든 모드에서 사람 승인이 필요하다(`APPROVAL_REJECTED` 시 재시도 금지).

## 3. 레퍼런스 문서 (작업 전 필요 섹션 읽기)

작업 성격에 따라 아래 레퍼런스를 온디맨드로 읽어 상세 규칙을 확인한다.

- **데이터 구조·좌표 수학·필드 의미**: [references/data-model.md](references/data-model.md)
  - `DocumentData`/`PageData`/`FrameData` 계층, 단 그리드 배치 수학(`colW`, 시작 x, span 폭), `static` vs `absolute`, `role` 사전, `zIndex` 밴드·텍스트 회피, 스레딩/오버셋, 락업, 표(`colspan`/`rowspan`), Q·H·Em·U 단위 환산식.
- **행동 강령·상황별 프로토콜·값 지정·오류 대응**: [references/editing-guide.md](references/editing-guide.md)
  - 목표 우선순위, 행동 강령 15조, `STALE_REVISION`/`idempotencyKey` 동시성 프로토콜, 상황→도구 매핑, 오버셋 해소/기사 흘리기/이미지/표/undo/콘텐츠 배치(Place Gun — §4.9) 프로토콜, D-29 값 지정 절차, 오류 코드 대응표.
- **디자인·조판 컨벤션·여백 해소·빈 프레임 자동 구성**: [references/design-guide.md](references/design-guide.md)
  - 기사 블록 해부(제목/부제/리드/본문/캡션/사진), 여백 해소 의사결정 트리(§2: 중심 사진 확대→제목 승격→부제 파고들기→단 변환→흘리기→땜기사 순서, 원문 축약 금지), 분량 초과(오버) 처리(§3), 빈 프레임 자동 구성 레시피(§4: `space.scan`→role 프레임 `frame.create`→`placeGun.place` 주입→`thread.link`는 넘침 시), 신규 문구 생성 승인 정책(§4), 흘리기·균형 룰(§5), 자기 검증 체크리스트(§6).
- **도구 44종 입출력·필드 사전·금지 실수**: [references/field-reference.md](references/field-reference.md)
  - 읽기 20종·문서 쓰기 21종·세션 3종 MCP 도구 파라미터 요약, 콘텐츠 조회 조건 모델·preset·sources, Place Gun 배치 플래그, 오류 코드, 주요 필드 enum 요약, 자주 하는 실수 16가지.
  - 모든 도구명은 `layout.` 네임스페이스 접두어를 가진다(예: `fonts.list` = `layout.fonts.list`). 레퍼런스 표에서는 간결함을 위해 접두어를 생략한다.

## 4. 에이전트 별도 설치 방법

이 디렉토리(`skills/publix-layout/`) 전체를 사용하는 AI 에이전트의 스킬 경로에 복사하거나 심볼릭 링크로 연결해 설치한다.

- **Claude Code**: `~/.claude/skills/publix-layout` (전역) 또는 `<workspace>/.claude/skills/publix-layout` (프로젝트)
- **Antigravity**: `~/.gemini/antigravity/skills/publix-layout` (전역) 또는 `<workspace>/.agent/skills/publix-layout`
- **Codex / 범용 Agent Skills**: `~/.agents/skills/publix-layout`
