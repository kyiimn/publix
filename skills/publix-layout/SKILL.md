---
name: publix-layout
description: >
  Publix 신문·지면 편집기(layout-ui)에 MCP 도구(layout.*)로 연결해 사람이 열어둔 지면을 읽고 편집하는
  도메인 지식 스킬. 지면 조판/배치, 오버셋(텍스트 넘침) 해소, 기사 흘리기, 프레임 이동·크기·속성 수정,
  텍스트 스타일·내부 단 그리드, 이미지 텍스트 회피(textWrapMode), 표 병합/해제(table.edit), 스레딩
  (thread.link)·락업(lockup) 작업을 할 때 사용한다. "지면 편집", "레이아웃 조정", "오버셋 해소",
  "기사 흘리기", "프레임 배치", "신문 조판" 같은 요청이라면 사용자가 스킬 이름을 언급하지 않아도
  반드시 참조한다.
---

# Publix 지면 편집 에이전트 스킬

> **중요**: 이 스킬은 MCP 서버 연결과 별도로 **에이전트 호스트에 설치**해 사용하는 지면 편집 도메인 지식입니다.
> (같은 내용이 MCP 서버의 `layout://docs/{data-model,editing-guide,field-reference}` 리소스로도 제공됩니다.)
>
> 이 스킬은 자체 완결(self-contained)이며 내부 소스 경로를 참조하지 않는다. 문서와 실제 동작이 충돌하면
> **MCP 도구 스키마(`listTools`)와 `layout.*.get`이 반환하는 라이브 데이터가 진실**이다.

## 1. 작업 시작 프로토콜

1. **지면 목록·세션 연결**: `layout.layouts.list`로 위임 사용자가 현재 lock 중인 지면 확인 → `layout.session.attach { layoutUid }`로 사람 승인(`sessionKey`, `scope`) 획득. (재개 시 `layout.sessions.list` 확인)
2. **문서 지도 파악**: `layout.document.summary`로 면과 프레임 id·`role`·`position`을 읽고 `header`/`ad` 고정 영역을 먼저 분리한다.
3. **도메인 자원 조회 (값 발명 금지)**: 편집 값을 정하기 전에 `layout.fonts.list`, `layout.colors.list`, `layout.styles.list`, `layout.units.get`으로 활성 글꼴·등록 CMYK 색상명·하우스 스타일 프리셋·회사 표시 단위를 확인한다.
4. **세부 조회 후 편집**: 필요한 대상만 `layout.page.get` / `layout.frame.get` / `layout.text.get` / `layout.image.get` / `layout.table.get` / `layout.thread.get`으로 읽고, `baseRevision`과 `idempotencyKey`를 포함해 변경한다. 논리적으로 묶인 여러 변경은 반드시 `layout.batch.apply`로 한 번의 undo 단위로 적용한다.

## 2. 절대 위반 금지 원칙

- **id 주소 지정만**: 선택 상태 기반 조작 금지. 모든 읽기·쓰기는 요소 `id`로만 수행한다.
- **저장 금지**: 에이전트는 문서를 저장하지 않는다. 저장은 사람 편집자의 몫이다.
- **원문 불변**: `text.replace` / `text.style`로 전체 컨텐츠 모델을 교체할 때도 기사 문자열은 수정하지 않는다(오버셋 해소를 위한 임의 축약 금지).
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
  - 목표 우선순위, 행동 강령 15조, `STALE_REVISION`/`idempotencyKey` 동시성 프로토콜, 상황→도구 매핑, 오버셋 해소/기사 흘리기/이미지/표/undo 프로토콜, D-29 값 지정 절차, 오류 코드 대응표.
- **도구 36종 입출력·필드 사전·금지 실수**: [references/field-reference.md](references/field-reference.md)
  - 읽기 15종·문서 쓰기 20종·세션 1종(`session.attach`) MCP 도구 파라미터 요약, 주요 필드 enum 요약, 자주 하는 실수 11가지.
  - 모든 도구명은 `layout.` 네임스페이스 접두어를 가진다(예: `fonts.list` = `layout.fonts.list`). 레퍼런스 표에서는 간결함을 위해 접두어를 생략한다.

## 4. 에이전트 별도 설치 방법

이 디렉토리(`skills/publix-layout/`) 전체를 사용하는 AI 에이전트의 스킬 경로에 복사하거나 심볼릭 링크로 연결해 설치한다.

- **Claude Code**: `~/.claude/skills/publix-layout` (전역) 또는 `<workspace>/.claude/skills/publix-layout` (프로젝트)
- **Antigravity**: `~/.gemini/antigravity/skills/publix-layout` (전역) 또는 `<workspace>/.agent/skills/publix-layout`
- **Codex / 범용 Agent Skills**: `~/.agents/skills/publix-layout`
