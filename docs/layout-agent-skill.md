# 지면 편집 AI 에이전트 SKILL 설치 안내

> **중요**: 지면 편집 도메인 스킬은 MCP 서버 로딩 시 동적 주입하는 구조가 아니라,
> **에이전트 호스트에 별도로 설치**하는 표준 Agent Skill 패키지([`skills/publix-layout/`](../skills/publix-layout/SKILL.md))로 제공됩니다.

## 패키지 구조 (단일 진실 소스)

```text
skills/publix-layout/
├── SKILL.md                        # YAML frontmatter + 핵심 행동 강령·시작 워크플로·레퍼런스 목차
└── references/
    ├── data-model.md               # 문서 계층·단 그리드 수학·좌표계·role·스레딩·락업·표·단위
    ├── editing-guide.md            # 행동 강령·동시성·상황별 프로토콜·값 지정 절차(D-29)·오류 대응표
    └── field-reference.md          # MCP 도구 35종 레퍼런스·필드 사전·금지 실수 목록
```

## 에이전트 호스트별 설치

`skills/publix-layout/` 디렉토리를 사용하는 에이전트 호스트의 스킬 경로에 복사하거나 심볼릭 링크로 설치합니다.

- **Claude Code**: `~/.claude/skills/publix-layout` (전역) 또는 `.claude/skills/publix-layout` (프로젝트)
- **Antigravity**: `~/.gemini/antigravity/skills/publix-layout` (전역) 또는 `.agent/skills/publix-layout` (프로젝트)
- **Codex / 범용 Agent Skills**: `~/.agents/skills/publix-layout`

## MCP 리소스 호환 미러

구형 또는 스킬 미설치 MCP 클라이언트와의 하위 호환을 위해 `mcp.server.ts`의
`layout://docs/data-model`, `layout://docs/editing-guide`, `layout://docs/field-reference`
리소스는 위 `skills/publix-layout/references/*.md`를 그대로 읽어 미러링합니다
(`LAYOUT_SKILL_DIR` 환경변수로 경로 재정의 가능).
