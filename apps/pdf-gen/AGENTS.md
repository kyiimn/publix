# pdf-gen — AGENTS.md

**Package Manager:** pnpm
**Package role:** CLI tool
**Architecture:** Stack · project structure → [`ARCHITECTURE.md`](./ARCHITECTURE.md)
**Rules:** Coding standards → root [`RULES.md`](../../RULES.md)

## COMMANDS

| Purpose | Command | Where |
|---------|---------|-------|
| Type check | `pnpm tsc --noEmit` | package dir |
| Run single test | `pnpm vitest run {filepath}` | package dir |
| Run all tests | `pnpm vitest run` | root |
| Build | `pnpm build` | **only on explicit request** |

> Type check and tests run autonomously after implementation. Build/deploy requires user approval.

## SAFETY & PERMISSIONS

### Autonomous execution allowed
- File reads, directory listing
- `tsc --noEmit`, `prettier`
- Single test file execution

### Requires user approval before execution
- Package install/remove (`pnpm add`, `pnpm remove`)
- `git push`, branch creation, PR creation
- File/directory deletion
- Full build or deployment
- `.env` file modification

## GIT CONVENTIONS

Inherits from root `AGENTS.md`. Conventional Commits. Pass `tsc --noEmit` before PR.

## FILE REFERENCES

```
@AGENTS.md                  # this file (package-specific rules)
@../../RULES.md             # root coding rules (required)
@ARCHITECTURE.md            # CLI structure and execution model
```

If root path is unknown: run `!git rev-parse --show-toplevel` to find it.
Starting work without root `RULES.md` is prohibited.

### Load by section — only when relevant

| When | File and section |
|------|-----------------|
| Writing or modifying code | `../../RULES.md#code-standards` |
| CLI structure / patterns | `ARCHITECTURE.md` |
| Writing tests | `../../RULES.md#code-standards` |
| Using the logger | `../../RULES.md#logger` |
| Build / execution rules | `ARCHITECTURE.md#execution-model` |
| Environment variables | `.env.example` |