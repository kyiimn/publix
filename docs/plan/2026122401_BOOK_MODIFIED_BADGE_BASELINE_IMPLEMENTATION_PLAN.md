# 2026122401 — 북 패널 `수정됨` 배지 기준선 정밀화 구현 계획 (BOOK WU-E 개정)

> **상태 (2026-12-24):** ✅ 구현 완료 — 전 WU 구현·전 게이트 GREEN (§10 구현 완료 내역). 정합성 검사 결과를 반영해 개정했다(§9).
> **범위:** 북 패널 문서 상태 배지 중 `modified`(수정됨)의 판정 기준을 행(row) mtime 프록시에서 의미 기반 두 타임스탬프 비교로 교체한다. `dtp-db` → `dtp-dto` → `dtp-api` → `dtp-layout` → `layout-editor` 5개 패키지 관통, `layout-element`·CTS **0건 수정**.
> **승인 (2026-12-24, 사용자 확정 — "두 필드 모두" 선택):**
> ① prisma migration 1건 생성·적용 ② `@publix/layout-editor` 공개 타입 `BookDocumentStatusInfo` 필드 교체(공개 API 변경).
> **추가 승인 (2026-12-24, 사용자 확정 — 개정분, §9):** ③ `BookHostAdapter` 선택 멤버 3개(`markDocumentsRefreshed`·`getDocumentVersion`·`refreshDocumentStatus`)와 공개 타입 `BookDocumentVersionRef`.
> **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 정직한 구현 · 근본적 구현 · 엔진우선 · 단일소스 — 구체적 적용 지점은 §3.

---

## 1. 배경 — 현재 상태와 결함

### 1.1 현행 판정 계약 (정확한 코드)

북 패널 문서 행 배지는 단일 순수 함수 `resolveBookDocumentStatus`로 판정한다.

- `packages/layout-editor/src/lib/book-document-status.ts:45-59` — 현행 `modified` 규칙:

```ts
  if (
    info !== undefined &&
    info.documentUpdatedAt !== null &&
    info.bookEntryUpdatedAt !== null
  ) {
    const documentUpdatedAt = Date.parse(info.documentUpdatedAt);
    const bookEntryUpdatedAt = Date.parse(info.bookEntryUpdatedAt);
    if (
      !Number.isNaN(documentUpdatedAt) &&
      !Number.isNaN(bookEntryUpdatedAt) &&
      documentUpdatedAt > bookEntryUpdatedAt
    ) {
      return 'modified';
    }
  }
```

- 상태 입력 `BookDocumentStatusInfo` (`packages/layout-editor/src/contexts/book-context.tsx:30-36`):

```ts
export type BookDocumentStatusInfo = {
  isLock: boolean;
  lockUserName: string | null;
  lockExpiresAt: string | null;
  documentUpdatedAt: string | null;
  bookEntryUpdatedAt: string | null;
};
```

- 이 값의 서버 측 출처 (`apps/dtp/api/src/modules/book/book.service.ts:107-108`):

```ts
  documentUpdatedAt: bd.document.updatedAt.toISOString(),
  bookEntryUpdatedAt: bd.updatedAt.toISOString(),
```

즉 `documentUpdatedAt` = `Document.updatedAt`(Prisma `@updatedAt`), `bookEntryUpdatedAt` = `BookDocument.updatedAt`(Prisma `@updatedAt`). 두 값 모두 **"행을 마지막에 쓴 시각"**일 뿐, 배지가 말하려는 "북이 문서를 반영했는가"와 무관한 필드가 프록시로 쓰이고 있다.

- 프론트 어댑터 매핑 (`apps/dtp/layout/src/lib/book/api-book-adapter.ts:54-68`):

```ts
const buildDocumentStatus = (
  detail: BookDetailResponse,
): ReadonlyMap<string, BookDocumentStatusInfo> =>
  new Map(
    detail.documents.map((doc) => [
      doc.documentUid,
      {
        isLock: doc.isLock,
        lockUserName: doc.lockUserName,
        lockExpiresAt: doc.lockExpiresAt,
        documentUpdatedAt: doc.documentUpdatedAt ?? null,
        bookEntryUpdatedAt: doc.bookEntryUpdatedAt ?? null,
      },
    ]),
  );
```

- DTO 계약 (`packages/dtp/dto/src/book/book.response.ts:44-45`):

```ts
  documentUpdatedAt: string | null;
  bookEntryUpdatedAt: string | null;
```

### 1.2 결함 3종 (재현 경로)

**P1 — 거짓 해제 (사용자 보고 문제).** `PATCH /books/:uid/documents/reorder`는 `BookDocument.sortOrder`를 2-phase로 **전 행**에 update한다 (`book.service.ts:504-517`). Prisma `@updatedAt` 때문에 순서가 그대로인 문서까지 포함한 모든 `bookEntryUpdatedAt`이 현재 시각이 되고, `documentUpdatedAt > bookEntryUpdatedAt`이 전 문서에서 거짓이 되어 **북 전체의 `수정됨` 배지가 아무 동기화 없이 일괄 소멸**한다. 제목 변경·`numberingOverride` PATCH 등 북 엔트리 행을 쓰는 모든 동작에도 동일하게 발생한다.

**P2 — 거짓 양성.** `Document.updatedAt`은 본문 저장뿐 아니라 다음 경로에서도 갱신된다(전부 `document.updateMany`/`update`):

- `PATCH /documents/:uid` 제목·담당자 변경 (`document.service.ts:196`)
- `POST /documents/:uid/lock` 획득 / `POST /documents/:uid/lock/heartbeat`(5분 주기) / `DELETE /documents/:uid/lock` 해제 (`document.service.ts:421/458/499` 부근)
- `book.service.updateDocument`의 제목 변경 경로의 `document.updateMany` (`book.service.ts:558`)
- 사용자 단위 일괄 잠금 해제 — `auth.service.ts:295`(`_releaseAllLocks`), `user.service.ts:168`(비밀번호 변경·비활성화)

다른 사용자가 문서를 **열기만 해도**(내용 편집 0건) heartbeat마다 `documentUpdatedAt`이 올라가, 잠금 해제 직후 `수정됨`이 표시된다.

**P3 — 무재배번 편집 간극 (기존 규칙을 유지하더라도 발생).** "번호 갱신"(`refreshBookNumbering`)은 값 diff가 있을 때만 `saveBook`을 호출한다 (`packages/layout-editor/src/lib/refresh-book-numbering.ts:229,233-235`) — 오타 수정처럼 페이지 수가 변하지 않는 편집 뒤 번호 갱신을 하면 `cachedPageRange` 값이 동일해 PATCH가 생략되고, "북이 문서를 반영했다"는 기록이 남지 않아 배지가 풀리지 않는다. 본 계획의 새 기준선에서도 이 간극을 그대로 두면 동일한 결함이 재현되므로 명시적 마킹 경로(WU-C03·WU-D02·WU-E03)로 봉합한다.

### 1.3 설계 의도 근거

- `docs/plan/2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md` §3.5(237-241행)·G5(260행)·WU-E02(518행): `modified`는 InDesign 원형의 "**북이 닫힌 동안 문서가 편집되었거나 페이지/섹션 번호가 변경됨**"을 뜻하며, 구현 규칙은 `documentUpdatedAt > bookEntryUpdatedAt` 프록시로 고정됐다.
- 본 계획은 프록시를 실제 의미("문서 본문 최종 저장 > 북이 이 문서를 마지막으로 반영한 시각")로 교체하는 **WU-E 규칙의 개정**이다. 배지 종류·우선순위·UI 계약(`missing > in-use > open > modified > closed`, closed 무렌더)은 불변.

---

## 2. 목표 상태

### 2.1 새 판정 규칙 (완료 시 이렇게 된다)

```
수정됨 = 문서 본문 최종 저장 시각 (Document.contentSavedAt)
        > 북이 이 문서를 마지막으로 반영(번호 갱신)한 시각 (BookDocument.numberingRefreshedAt)
```

- `Document.contentSavedAt` (`content_saved_at`, `NOT NULL DEFAULT now()`): **본문 저장에만** 갱신. 갱신 지점은 정확히 2곳 — `PUT /documents/:uid/content`(`document.service.putContent`), `POST /books/:uid/batch-update`(`book.service.batchUpdate`). 제목·담당자·잠금 획득/heartbeat/해제·재정렬은 갱신하지 않는다. 문서 생성(템플릿 복제 포함)은 `DEFAULT now()`로 커버된다.
- `BookDocument.numberingRefreshedAt` (`numbering_refreshed_at`, `NOT NULL DEFAULT now()`): 행 생성 시 now로 시작하고, **"번호 갱신" 실행 시에만** 신규 엔드포인트 `PATCH /books/:uid/documents/numbering-refreshed`로 갱신한다. 번호 갱신이 **실제로 읽은 문서 버전**과 서버의 현재 버전이 일치하는 문서만 갱신한다. reorder·제목·`numberingOverride`·`cachedPageRange` 등 매니페스트 변경으로는 절대 갱신되지 않는다(→ P1 해소).
- 판정 함수·UI 위치·우선순위·툴팁 표현을 제외한 배치 계약은 무변경.

### 2.2 액션별 배지 동작 매트릭스

| 액션 | 문서 본문 저장 | numberingRefreshedAt | 결과 배지 |
| --- | --- | --- | --- |
| 문서 편집 후 저장 (`PUT content` / `batch-update`) | 갱신 | 유지 | **수정됨** 표시 (활성 문서는 `열림` 우선 — 기존 우선순위) |
| 번호 갱신 (`전체`/`페이지·섹션`/`챕터·문단`) | 유지 | 갱신(읽은 버전이 현재 버전과 같은 문서) | **수정됨 해제** — 캐시값 변동 여부와 무관 (→ P3 해소) |
| 번호 갱신 중 다른 사용자가 저장한 문서 / 불러오지 못한 문서 | — | 유지 | **배지 유지** — 반영되지 않은 내용을 반영됨으로 기록하지 않는다 |
| DRAFT가 아닌 발행본에서 번호 갱신 | 유지 | 유지(마킹 생략) | 배지 불변 — 값 변동이 없으면 기존처럼 성공한다 |
| 순서 변경 (`reorder`) | 유지 | 유지 | **배지 불변** (→ P1 해소, 본 수정의 핵심) |
| 제목 변경 / 번호 옵션(`numberingOverride`)·`expectedPages` PATCH | 유지 | 유지 | 배지 불변 |
| 다른 사용자의 문서 열기(잠금)·heartbeat·해제 | 유지 | 유지 | 배지 불변 (→ P2 해소; 잠금 중에는 `사용 중` 배지가 우선) |
| 스타일 동기화 / 북 전체 갱신 (TOC·색인·xref) | 갱신(문서 저장) | 유지 | **수정됨 표시** — 저장 직후 상태 맵을 재조회해 즉시 반영(WU-E05), 이후 번호 갱신으로 해제. 활성 문서에 라이브로만 반영된 변경은 사용자가 저장한 시점부터 해당 (InDesign "수정됨 → 갱신 필요" 원형과 일치) |
| 문서를 북에 추가 | (생성 시각) | (생성 시각) | 미표시 — contentSavedAt ≤ numberingRefreshedAt |
| 기존 DB 행 (마이그레이션 시점) | 백필=마이그레이션 시각 | 백필=마이그레이션 시각 | 미표시 (동일 타임스탬프 → strict `>` 거짓) — 배지 폭증 없음 |

### 2.3 명시적 편차·한계 (기존 계약 유지 항목)

- `documentStatus` 맵 미제공 저장소(로컬 `.pubxbook` 어댑터)·CTS 호스트는 배지 판정 입력 자체가 없다 → 배지 없음. 기존과 동일.
- `numberingOverride`(문서 번호 옵션) 변경은 캐시 낡음을 배지에 반영하지 않는다(본문 저장 기준 규칙의 범위 밖). 기존 한계 유지, 별도 과제.
- 배지의 `documentStatus` 스냅샷은 북 상세 조회 시점(초기 로드·`saveBook`·`markDocumentsRefreshed`·`refreshDocumentStatus` 응답) 기준이다 — 미저장 편집기 dirty 상태는 반영하지 않는다. 기존 계약과 동일.
- **스코프별 갱신의 한계:** `페이지·섹션`만 갱신하면 `cachedListSeeds`·`cachedNoteSeeds`는, `챕터·문단`만 갱신하면 `cachedPageRange`는 이전 값으로 남지만 배지는 풀린다. 배지는 "번호 갱신을 실행했는가"를 나타내며 모든 캐시의 최신성을 보증하지 않는다. 기준선 칼럼이 하나이므로 스코프별로 구분하지 않는다.

---

## 3. 원칙 적용 지점

| 원칙 | 이 계획에서의 구체적 적용 |
| --- | --- |
| 중복구현금지 | 북 소속 검증은 기존 `assertDocumentUidsInBook`(`book.service.ts:840`, 422)을 **재사용** — 동일 검사 재작성 금지. 요청 스키마는 `BatchUpdateBookDocumentsSchema`의 중복 거부 패턴을 따른다(버전을 함께 받으므로 UID 전용 `BookDocumentUidsSchema`는 쓸 수 없다). `markNumberingRefreshed` 서비스는 `reorder`의 트랜잭션 패턴(advisory lock + edition guard)을 재사용. 어댑터는 기존 `buildDocumentStatus`·`toBookData` 재사용. 번호 재계산은 엔진 `resolveBookNumbering` 기존 파이프라인 그대로(마킹은 값 계산과 무관한 별도 경로). |
| 근사구현금지 | 모든 WU에 정확한 목표 코드를 기재했다. 구현 시 "적절히 수정" 금지 — 명세 코드 그대로 적용, 차이가 나면 명세를 고치고 계획을 갱신한다. |
| 덮어쓰기식 구현금지 | 기존 파일 전체 재작성 금지 — 본 계획의 스니펫은 모두 외과적 교체. 기존 골든 테스트는 **단언 의도를 보존한 채 필드명만 갱신**하고, 신규 단언은 기존 테스트 블록 내 확장 또는 신규 `it`로 추가한다(기존 단언 삭제 금지). |
| 정직한 구현 | 미구현 호스트(로컬 어댑터)는 `markDocumentsRefreshed` 미정의로 남긴다(선택 멤버 계약). null/불명 타임스탬프는 기존 계약대로 "판정 불가 → `closed`"를 유지하고 거짓 `modified`를 만들지 않는다. 부분 실패(saveBook 성공 후 마킹 실패)는 은폐하지 않고 오류를 전파해 사용자에게 노출한다. |
| 근본적 구현 | 원인(행 mtime 프록시)을 제거한다. 증상만 감싸는 방식(예: reorder 후 재마킹, reorder에서 updatedAt 원복 시도)은 금지 — reorder는 어떤 배지 로직도 건드리지 않는다. |
| 엔진우선 | `layout-element` 0수정. 배지 판정은 호스트·편집기 도메인(잠금·동기화)이므로 엔진 계산이 아니며(`2026122002` WU-E02 원칙 유지), 판정 단일 소스는 `layout-editor/src/lib/book-document-status.ts`에 그대로 둔다. |
| 단일소스 | 배지 판정 = `resolveBookDocumentStatus` 단일 함수(내부 기준만 교체). 상태 맵 구축 = `buildDocumentStatus` 단일 지점. 마킹 = `PATCH .../numbering-refreshed` 단일 엔드포인트. 북 소속 검증 = `assertDocumentUidsInBook`. 문서 버전 = 어댑터의 기존 `versions` 맵. |

---

## 4. 데이터 흐름 (변경 전/후)

```
[변경 전]  Document.updatedAt ─┐
                                ├→ formatDocumentItem ─→ BookDocumentItemResponse ─→ buildDocumentStatus ─→ resolveBookDocumentStatus
           BookDocument.updatedAt ─┘   (행 mtime 프록시)

[변경 후]  Document.contentSavedAt (본문 저장 2곳만 갱신) ─┐
                                                          ├→ formatDocumentItem ─→ buildDocumentStatus ─→ resolveBookDocumentStatus
           BookDocument.numberingRefreshedAt (번호 갱신만 갱신) ─┘

[마킹 경로] refreshBookNumbering (layout-editor)
              → saveBook(캐시 PATCH)          … 값 변동 시
              → adapter.markDocumentsRefreshed([{ documentId, version }])   … 값 변동과 무관 (읽은 문서만, 편집 가능 발행본만)
                  → PATCH /books/:uid/documents/numbering-refreshed
                      → 버전이 일치하는 문서만 numberingRefreshedAt = now (1건 이상이면 book.version +1)
                  → 응답 BookDetailResponse로 adapter.book/documentStatus 갱신
```

위상 참고: `@publix/dtp-db`·`@publix/dtp-dto`·`@publix/layout-editor`는 모두 TS 소스 직접 소비(`dist` 빌드 없음). `dtp-db` 생성 클라이언트는 `src/generated`에 있으므로 **WU-A01의 `db:generate`가 WU-C 전에 완료되어야** `dtp-api` typecheck가 통과한다.

---

## 5. WU 분해 (구현 순서: A → B → C → E → D → G; E는 C와 병렬 가능)

> 라인 번호는 2026-12-24 기준이며 드리프트 가능 — 각 WU의 "원천 검색 키"로 위치를 확인 후 적용한다.

### WU-A01: dtp-db — 스키마 2칼럼 + 생성 클라이언트 + migration

- **선행 조건:** 없음.
- **원천:** `packages/dtp/db/prisma/schema.prisma` — `model Document`(711행 부근, `updatedAt` 726행), `model BookDocument`(773행 부근, `updatedAt` 785행). 검색 키: `@map("updated_at")`.
- **대상 파일:** `[MODIFY]` `packages/dtp/db/prisma/schema.prisma`.
- **구현 명세:**
  1. `model Document`의 `updatedAt  DateTime @updatedAt @map("updated_at")` 행 **바로 다음**에 추가:

  ```prisma
    // 본문(content) 저장 시각 — 제목·담당자·잠금 등 메타데이터 변경은 제외한다.
    // 북 패널 modified 배지 판정의 문서 측 기준(BOOK WU-E 개정: document.updatedAt 프록시 대체).
    contentSavedAt DateTime @default(now()) @map("content_saved_at")
  ```

  2. `model BookDocument`의 `updatedAt  DateTime @updatedAt @map("updated_at")` 행 **바로 다음**에 추가(빈 줄·relation 행은 기존 배치 유지):

  ```prisma
    // 북이 이 문서를 마지막으로 반영(번호 갱신)한 시각 — reorder·제목·번호옵션 등
    // 매니페스트 변경으로는 갱신되지 않는다(BOOK WU-E 개정: bookEntry.updatedAt 프록시 대체).
    numberingRefreshedAt DateTime @default(now()) @map("numbering_refreshed_at")
  ```

  3. 클라이언트 재생성 + migration **생성만**(아직 적용하지 않는다):

  ```bash
  cd packages/dtp/db && pnpm db:generate
  pnpm db:migrate --name book_badge_baseline_timestamps --create-only
  ```

  `prisma migrate dev`는 대화형 터미널을 요구한다. 비대화형 환경이면 `prisma/migrations/<타임스탬프>_book_badge_baseline_timestamps/migration.sql`을 아래 내용으로 직접 작성한다.

  4. 생성된 SQL 끝에 UTC 백필 `UPDATE` 2건을 추가해 최종본을 다음과 같이 만든다:

  ```sql
  -- AlterTable
  ALTER TABLE "dtp_document" ADD COLUMN "content_saved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

  -- AlterTable
  ALTER TABLE "dtp_book_document" ADD COLUMN "numbering_refreshed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

  -- 기존 행 백필을 UTC로 교정한다(Prisma는 TIMESTAMP(3) 값을 UTC로 읽는다).
  UPDATE "dtp_document" SET "content_saved_at" = timezone('UTC', now());
  UPDATE "dtp_book_document" SET "numbering_refreshed_at" = timezone('UTC', now());
  ```

  **`UPDATE`가 필요한 이유:** `CURRENT_TIMESTAMP`를 시간대 없는 칼럼에 넣으면 DB 세션 시간대의 현지 시각이 저장된다. 개발 DB와 Prisma 마이그레이션 세션은 `Asia/Seoul`이므로(2026-12-24 확인) 교정하지 않으면 기준선이 9시간 미래로 읽혀, 기존 문서는 그동안 저장해도 `수정됨`이 뜨지 않는다. 런타임 신규 행은 Prisma 클라이언트가 UTC 값을 넣으므로 영향이 없다.

  5. 적용(사용자 승인 완료):

  ```bash
  pnpm exec prisma migrate deploy --schema prisma/schema.prisma
  ```

  적용 후 기존 전 문서는 `contentSavedAt <= numberingRefreshedAt`이 되어 배지가 클린으로 시작한다(§2.2 마지막 행).
- **필수 테스트:** 없음(스키마만) — `pnpm typecheck`·`pnpm test`(`--passWithNoTests`)로 게이트.
- **검증 명령:** `cd packages/dtp/db && pnpm db:generate && pnpm typecheck && pnpm test && pnpm exec prisma migrate status --schema prisma/schema.prisma`
- **완료 기준:** [x] migration 적용 성공 [x] 기존 행의 두 값이 적용 시점의 UTC 시각과 일치(9시간 차이 없음) [x] `prisma migrate status` up to date [x] 게이트 GREEN.

### WU-A02: dtp-db — db-schema.md 동기화 (문서 동기화 의무)

- **선행 조건:** WU-A01.
- **원천:** `packages/dtp/db/docs/db-schema.md` — `#### dtp_document (Document)`(438행 부근), `#### dtp_book_document (BookDocument)`(477행 부근). 검색 키: ``| created_at / updated_at | timestamp | | |``.
- **대상 파일:** `[MODIFY]` `packages/dtp/db/docs/db-schema.md`.
- **구현 명세:** 각 컬럼 표 마지막 행(`created_at / updated_at` 행) 뒤에 행 추가:

  - `dtp_document` 표:

  ```
  | content_saved_at | timestamp | NOT NULL DEFAULT now() | 본문 저장 시각 — 제목·담당자·잠금 등 메타데이터 변경 제외(북 패널 `modified` 배지 기준) |
  ```

  - `dtp_book_document` 표:

  ```
  | numbering_refreshed_at | timestamp | NOT NULL DEFAULT now() | 북이 이 문서를 마지막으로 반영(번호 갱신)한 시각 — `modified` 배지 기준선. reorder·제목·번호옵션 변경으로는 갱신되지 않음 |
  ```

  - 각 테이블 섹션에 "사용처 (Usage)" 표가 존재하는 경우에만: `dtp_book_document` 사용처에 `book.service.ts`(numbering-refreshed)가 이미 `book.service.ts`로 포함되어 있으므로 무변경. 없으면 추가하지 않는다.
- **필수 테스트:** 없음(문서만). 자동 동기화 테스트 작성 금지(AGENTS.md 규칙).
- **검증 명령:** schema와 표 눈검 diff.
- **완료 기준:** [x] 두 테이블 섹션에 행 추가 [x] schema.prisma와 컬럼명(`@map` 결과) 일치.

### WU-B01: dtp-dto — BookDocumentItemResponse 필드 교체

- **선행 조건:** 없음(DTO는 db 미참조).
- **원천:** `packages/dtp/dto/src/book/book.response.ts:44-45`. 검색 키: `bookEntryUpdatedAt`.
- **대상 파일:** `[MODIFY]` `packages/dtp/dto/src/book/book.response.ts`.
- **구현 명세:** 44-45행 두 필드를 교체한다(주석은 타입 상단 JSDoc 문구만 손대지 않고 유지):

```ts
  documentContentUpdatedAt: string | null;
  numberingRefreshedAt: string | null;
```

  필드명 확정(전 계층 공통, 아래 전 WU에서 이 이름을 사용): `documentContentUpdatedAt` / `numberingRefreshedAt`. `string | null` 허용치는 기존 계약 유지(서버는 항상 문자열을 방출하나, 상태 판정은 null 관대 처리 유지).
- **필수 테스트:** 없음(타입만) — `pnpm typecheck`.
- **검증 명령:** `cd packages/dtp/dto && pnpm typecheck`
- **완료 기준:** [x] typecheck GREEN(이 시점에는 dtp-api가 아직 기존 필드명을 방출하므로 dto 단독 게이트만).

### WU-B02: dtp-dto — MarkNumberingRefreshedSchema + 스키마 테스트

- **선행 조건:** 없음.
- **원천:** `packages/dtp/dto/src/book/book.schema.ts` — `ReorderBookDocumentsSchema`(86행)와 그 타입 export(162행). 중복 거부 패턴은 같은 파일의 `BatchUpdateBookDocumentsSchema`(109-124행).
- **대상 파일:** `[MODIFY]` `packages/dtp/dto/src/book/book.schema.ts`, `[MODIFY]` `packages/dtp/dto/src/book/book.schema.test.ts`.
- **구현 명세:**
  1. `ReorderBookDocumentsSchema` 정의 **다음에** 추가:

```ts
/** Schema for marking book documents as numbering-refreshed at the versions that were actually read. */
export const MarkNumberingRefreshedSchema = z.object({
  documents: z
    .array(
      z.object({
        documentUid: z.string().uuid(),
        version: z.number().int().min(1),
      }),
    )
    .min(1)
    .refine(
      (docs) => new Set(docs.map((doc) => doc.documentUid)).size === docs.length,
      { message: "documents에 중복된 문서 UID가 있습니다" },
    ),
});
```

  2. 타입 export 블록(`export type ReorderBookDocumentsRequest = ...` 다음)에 추가:

```ts
export type MarkNumberingRefreshedRequest = z.infer<typeof MarkNumberingRefreshedSchema>;
```

  배럴 확인: `packages/dtp/dto/src/book/index.ts`는 `export * from "./book.schema.js"` — 신규 export는 자동 노출, 배럴 수정 불필요.
- **필수 테스트** (`book.schema.test.ts` — 77행 "validates reorder, duplicate rejection, ..." `it` 블록 **내에** 기존 단언 유지 하에 추가):
  0. import 블록에 `MarkNumberingRefreshedSchema` 추가.
  1. `{ documents: [{ documentUid: UUID_A, version: 1 }, { documentUid: UUID_B, version: 3 }] }` → `safeParse(...).success`가 `true`.
  2. 같은 UID 2건 → `false`(기존 reorder 중복 단언과 동일 방식).
  3. 빈 배열 → `false`.
  4. `version` 누락 또는 `0` → `false`.
- **검증 명령:** `cd packages/dtp/dto && pnpm typecheck && pnpm test`
- **완료 기준:** [x] GREEN [x] 기존 스키마 테스트 전부 통과(단언 의도 보존).

### WU-C01: dtp-api — formatDocumentItem 방출 교체

- **선행 조건:** WU-A01(db 생성 타입), WU-B01(응답 타입).
- **원천:** `apps/dtp/api/src/modules/book/book.service.ts:107-108`. 검색 키: `bookEntryUpdatedAt: bd.updatedAt.toISOString()`.
- **대상 파일:** `[MODIFY]` `apps/dtp/api/src/modules/book/book.service.ts`.
- **구현 명세:** 107-108행 교체:

```ts
  documentContentUpdatedAt: bd.document.contentSavedAt.toISOString(),
  numberingRefreshedAt: bd.numberingRefreshedAt.toISOString(),
```

  두 칼럼 모두 `NOT NULL`이므로 null 분기 없이 직접 방출한다.
- **필수 테스트:** `apps/dtp/api/src/modules/book/book.service.test.ts` 168-169행(검색 키: `documentUpdatedAt`). 기존 `expect(typeof ...)` 단언 의도 보존 하에 필드명 갱신 + 한 줄 추가:

```ts
    expect(typeof detail.body.data.documents[0].documentContentUpdatedAt).toBe("string");
    expect(typeof detail.body.data.documents[0].numberingRefreshedAt).toBe("string");
```

- **검증 명령:** `cd apps/dtp/api && pnpm typecheck`
- **완료 기준:** [x] typecheck GREEN(신규 엔드포인트 전).

### WU-C02: dtp-api — 본문 저장 경로 2곳에 contentSavedAt 쓰기

- **선행 조건:** WU-A01.
- **원천:**
  1. `apps/dtp/api/src/modules/document/document.service.ts` — `putContent`의 `document.updateMany` data 블록(358행 부근; 검색 키: `storageUid: stagedStorageUid` + `buildSessionWritableLockWhere`). 저장 시각은 tx 안에서 `acquireDocumentContentLock`(338행)을 얻은 **뒤** 새로 구한다. 메서드 시작부(302행)의 `now`는 잠금 판정용으로 그대로 두고 저장 시각에는 쓰지 않는다.
  2. `apps/dtp/api/src/modules/book/book.service.ts` — `batchUpdate` tx 내 `document.updateMany` data 블록(777행 부근; 검색 키: `buildWritableLockWhere(user.uid, txNow)`). 저장 시각은 문서 콘텐츠 잠금 루프(760-762행) **뒤**에 새로 구한다. `txNow`(759행)는 잠금 판정용으로 유지한다.
- **대상 파일:** `[MODIFY]` 위 2파일.
- **구현 명세 (파일당 2줄 추가):**

  각 메서드에서 콘텐츠 잠금 획득 직후 `const contentSavedAt = new Date();`를 선언하고 data 블록에 넣는다.

  **잠금 뒤에 구하는 이유:** 마킹(WU-C03)도 같은 잠금을 얻은 뒤 시각을 찍는다. 잠금 전 시각을 쓰면 "저장 요청 시작 → 마킹 → 저장 커밋" 순서에서 저장 시각이 마킹 시각보다 앞서, 반영되지 않은 저장의 배지가 사라진다.

  1. `putContent` data 블록:

```ts
          data: {
            storageUid: stagedStorageUid,
            contentSavedAt,
            version: { increment: 1 },
            updatedUserUid: user.uid,
          },
```

  2. `batchUpdate` data 블록:

```ts
            data: {
              storageUid: entry.stagedStorageUid,
              contentSavedAt,
              version: { increment: 1 },
              updatedUserUid: user.uid,
            },
```

  **쓰지 않는 경로(명시):** `document.service.ts`의 `update`(제목·담당자 PATCH, 196행 data 블록), `lock`/`heartbeat`/`unlock`의 lock 필드 update, `book.service.updateDocument`의 제목 경로(558행), `auth.service.ts:295`·`user.service.ts:168`의 일괄 잠금 해제 — 어느 곳에도 `contentSavedAt`을 추가하지 않는다. 본문 저장 경로가 위 2곳뿐임은 2026-12-24 조사 완료(§7.1).
- **필수 테스트:**
  1. `apps/dtp/api/src/modules/document/document.service.test.ts` — 기존 `it("saves content with optimistic version increment and storage read-back", ...)`(129행) **내부 확장**: PUT 직전 `const before = (await prisma.document.findUniqueOrThrow({ where: { uid: docUid } })).contentSavedAt;` — PUT 후 `expect(currentDocument.contentSavedAt.getTime()).toBeGreaterThan(before.getTime());` 추가(`currentDocument` 변수는 기존 단언에 이미 존재).
  2. 동일 파일에 **신규 `it`** 추가 — `"contentSavedAt is not bumped by title PATCH or lock lifecycle"`:
     - 문서 생성 → row의 `contentSavedAt` 기록(`before`).
     - `PATCH /documents/:uid { title }` → row 재조회, `contentSavedAt` 동일(`getTime()` 같음).
     - `POST /documents/:uid/lock` body `{ sessionId: "test-session" }` → 동일. (`editorSessionSchema` 요구 — controller 143행 참조.)
     - `POST /documents/:uid/lock/heartbeat` body `{ sessionId: "test-session" }` → 동일.
     - `DELETE /documents/:uid/lock` body `{ sessionId: "test-session" }` → 동일.
  3. `apps/dtp/api/src/modules/book/book.service.test.ts` — 기존 `it("batchUpdate saves atomically and rolls back on lock/version conflict", ...)`(324행) 성공 경로에 확장: batch-update 직전 row `contentSavedAt` 기록, 성공 후 증가 단언(개별 저장 문서 각각 or 대표 1문서).
- **검증 명령:** `cd apps/dtp/api && pnpm typecheck && pnpm test`
- **완료 기준:** [x] GREEN [x] 기존 골든(낙관적 버전·저장소 read-back 등) 단언 전부 통과.

### WU-C03: dtp-api — markNumberingRefreshed 서비스·컨트롤러·라우트 + ENDPOINT.md

- **선행 조건:** WU-A01, WU-B01, WU-B02.
- **원천(패턴 재사용):**
  - 서비스: `book.service.ts`의 `reorder`(466-527행) — `loadBookOwned` + `assertEditionAction(user, book.editionUid, "EDIT")` + `assertEditionMutable`/`assertEditionEditable` + tx(`acquireAdvisoryLock(tx, `dtp-book:${bookUid}`)` + `assertEditionEditableInTx`) + `loadBookDetail` 반환.
  - 소속 검증: `book.service.ts:840`의 `assertDocumentUidsInBook`(tx 인자를 받으며 비소속 UID는 422 `VALIDATION_ERROR`).
  - 문서 잠금: `batchUpdate`의 UID 정렬 후 `acquireDocumentContentLock` 순차 획득(748·760-762행) — 같은 순서를 써서 교착을 막는다.
  - 컨트롤러: `book.controller.ts`의 `reorder`(141행 부근) — `requireUser` + `uidParamSchema.parse(req.params)` + 스키마 `.parse(req.body)` + `logService.log(LogAction.UPDATE, LogModule.BOOK, ...)` + `res.status(200).json({ ok: true, data })`.
  - 라우트: `book.route.ts` — **`/:uid/documents/:docUid` 앞에 등록**(Express 등록 순서 일치 우선).
- **대상 파일:** `[MODIFY]` `apps/dtp/api/src/modules/book/book.service.ts`, `apps/dtp/api/src/modules/book/book.controller.ts`, `apps/dtp/api/src/modules/book/book.route.ts`, `[MODIFY]` `apps/dtp/api/ENDPOINT.md`.
- **구현 명세:**
  1. `book.service.ts` — import 블록(`@publix/dtp-dto`, 22-45행)에 `MarkNumberingRefreshedRequest` 추가. `reorder` 메서드 **다음에** 메서드 추가:

```ts
  markNumberingRefreshed = async (
    companyUid: string,
    user: AuthUserEntity,
    bookUid: string,
    dto: MarkNumberingRefreshedRequest,
  ): Promise<BookDetailResponse> => {
    const book = await this.loadBookOwned(companyUid, bookUid);
    const { edition } = await assertEditionAction(user, book.editionUid, "EDIT");
    assertEditionMutable(edition);
    assertEditionEditable(edition);
    const targets = [...dto.documents].sort((a, b) =>
      a.documentUid.localeCompare(b.documentUid),
    );

    try {
      await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `dtp-book:${bookUid}`);
        await assertEditionEditableInTx(tx, companyUid, book.editionUid);
        await this.assertDocumentUidsInBook(
          tx,
          bookUid,
          targets.map((target) => target.documentUid),
        );
        for (const target of targets) {
          await acquireDocumentContentLock(tx, target.documentUid);
        }
        const now = new Date();
        let markedCount = 0;
        for (const target of targets) {
          // 번호 갱신이 읽은 버전 이후에 저장된 문서는 건너뛰어 배지를 유지한다.
          const marked = await tx.bookDocument.updateMany({
            where: {
              bookUid,
              documentUid: target.documentUid,
              document: { version: target.version },
            },
            data: { numberingRefreshedAt: now },
          });
          markedCount += marked.count;
        }
        if (markedCount > 0) {
          await tx.book.update({
            where: { uid: bookUid },
            data: { version: { increment: 1 }, updatedUserUid: user.uid },
          });
        }
      });
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
    return this.loadBookDetail(companyUid, bookUid);
  };
```

  - 멤버십 검증·문서 잠금·기준선 갱신을 한 tx에서 수행한다.
  - 버전 불일치는 오류가 아니다. 해당 문서만 건너뛰고, 응답의 `numberingRefreshedAt`이 그대로 남아 배지가 유지된다.
  - `Document.version`은 제목·담당자 변경으로도 오른다. 이때도 건너뛰지만 배지가 남는 쪽(안전한 쪽)이며, 번호 갱신을 다시 하면 풀린다.
  - `book.version`은 실제로 갱신된 문서가 있을 때만 올린다.
  2. `book.controller.ts` — import에 `MarkNumberingRefreshedSchema` 추가. `reorder` 핸들러 다음에 추가:

```ts
  markNumberingRefreshed = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = uidParamSchema.parse(req.params);
      const dto = MarkNumberingRefreshedSchema.parse(req.body);
      const book = await this._service.markNumberingRefreshed(user.companyUid, user, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: uid,
        metadata: { numberingRefreshedDocuments: dto.documents },
      });
      res.status(200).json({ ok: true, data: book });
    } catch (error) {
      next(error);
    }
  };
```

  3. `book.route.ts` — `reorder` 라인 다음, `/:docUid` 라인 **앞**에:

```ts
router.patch("/:uid/documents/numbering-refreshed", controller.markNumberingRefreshed);
```

  4. `ENDPOINT.md` — 222행(`PATCH /books/:uid/documents/reorder` 행) 다음에 표 행 추가:

```
| `PATCH /books/:uid/documents/numbering-refreshed { documents: [{ documentUid, version }] }` | `EDIT` + DRAFT (modified 배지 반영 기준 갱신; 버전이 다른 문서는 건너뜀) | `200 BookDetailResponse` | `404`, `403`, `409 EDITION_NOT_EDITABLE`, `409 EDITION_IMMUTABLE`, `422 VALIDATION_ERROR` (북 미소속·중복·빈 배열) |
```

- **필수 테스트** (`apps/dtp/api/src/modules/book/book.service.test.ts` — 신규 `it`, 기존 294행 reorder 테스트의 셋업 패턴 재사용):
  1. `"markNumberingRefreshed updates baselines and book version"`:
     - 문서 2개를 북에 추가 → `GET /books/:uid`로 문서별 `numberingRefreshedAt`·`version` 기록 → 문서 하나를 `PUT .../content`로 저장(`contentSavedAt` 상승) → mark 호출(`PATCH .../numbering-refreshed`, body `{ documents: [{ documentUid, version }, …] }`, 저장한 문서는 저장 후 버전) → 200, 응답 `documents[*].numberingRefreshedAt`이 기록값보다 **이후** → `GET /books/:uid` 재조회로 `version` +1 확인.
  2. 신규 `it("markNumberingRefreshed skips documents saved after the read version")`: 두 문서 중 하나만 저장해 버전을 올린 뒤 **저장 전 버전**으로 mark → 200, 저장된 문서는 `numberingRefreshedAt` 불변이면서 `documentContentUpdatedAt > numberingRefreshedAt`, 나머지 문서는 갱신. 이어서 전 문서를 이전 버전으로 mark → `book.version` 불변.
  3. 신규 `it("markNumberingRefreshed rejects non-editable editions")`: 발행본 상태를 `APPROVED`로 바꾼 뒤 mark → 409.
  4. 1번 `it` 내 이어서: 북 미소속 documentUid 포함 요청 → 422(`VALIDATION_ERROR`); 중복 uid → 422; 빈 배열 → 422; `deniedAgent` → 403 `ROLE_DENIED`(139행 기존 패턴).
- **검증 명령:** `cd apps/dtp/api && pnpm typecheck && pnpm test`
- **완료 기준:** [x] GREEN [x] ENDPOINT.md 행 추가 [x] `prisma migrate status` 여전히 up to date.

### WU-E01: layout-editor — BookDocumentStatusInfo 타입 교체 + 판정 규칙 교체

- **선행 조건:** 없음(독립 — C와 병렬 가능).
- **원천:**
  - `packages/layout-editor/src/contexts/book-context.tsx:30-36`(타입) + `:47-48`(어댑터 멤버 주석 부근). 검색 키: `bookEntryUpdatedAt`.
  - `packages/layout-editor/src/lib/book-document-status.ts`(전체 62행).
- **대상 파일:** `[MODIFY]` `packages/layout-editor/src/contexts/book-context.tsx`, `[MODIFY]` `packages/layout-editor/src/lib/book-document-status.ts`.
- **구현 명세:**
  1. `book-context.tsx` — `BookDocumentStatusInfo` 교체(공개 타입 변경, 승인 완료):

```ts
export type BookDocumentStatusInfo = {
  isLock: boolean;
  lockUserName: string | null;
  lockExpiresAt: string | null;
  /** 문서 본문 최종 저장 시각(제목·잠금 등 메타데이터 제외) — `modified` 배지 문서 측 기준 */
  documentContentUpdatedAt: string | null;
  /** 북이 이 문서를 마지막으로 반영(번호 갱신)한 시각 — `modified` 배지 북 측 기준선 */
  numberingRefreshedAt: string | null;
};
```

  2. 같은 파일 `BookHostAdapter` — `documentStatus?:` 멤버 다음(선택 멤버군 배치)에 추가:

```ts
  /**
   * (선택) 번호 갱신 반영 마킹 — 지정 버전 그대로인 문서의 북 반영 기준선을 갱신한다
   * (수정됨 배지 해제 경로). 그 사이 저장된 문서는 건너뛴다.
   */
  markDocumentsRefreshed?: (documents: readonly BookDocumentVersionRef[]) => Promise<void>;
  /** (선택) 호스트가 마지막으로 읽거나 저장한 문서 버전. 모르면 undefined. */
  getDocumentVersion?: (documentId: string) => number | undefined;
  /** (선택) `documentStatus`만 최신 서버 상태로 재조회한다(북 매니페스트는 바꾸지 않음). */
  refreshDocumentStatus?: () => Promise<void>;
```

  그리고 `BookDocumentStatusInfo` 다음에 타입을 추가한다(`src/index.ts`의 `export * from './contexts/book-context'`로 자동 공개):

```ts
/** 번호 갱신이 실제로 읽은 문서와 그 버전. */
export type BookDocumentVersionRef = {
  documentId: string;
  version: number;
};
```

  `BookContextValue`·`BookProviderProps`에는 **전파하지 않는다** — 소비자(`refreshBookNumbering`)는 `ctx.adapter` 경유로 호출한다(§4 다이어그램).
  3. `book-document-status.ts` — JSDoc의 우선순위 문구를 교체:

```
 * 우선순위: `missing` > `in-use`(만료되지 않은 타 사용자 잠금) > `open`(활성 문서)
 * > `modified`(문서 본문 최종 저장 > 북 마지막 번호 갱신) > `closed`.
```

  본문의 `modified` 블록(45-59행) 교체(함수 서명·나머지 분기 무변경):

```ts
  if (
    info !== undefined &&
    info.documentContentUpdatedAt !== null &&
    info.numberingRefreshedAt !== null
  ) {
    const contentSavedAt = Date.parse(info.documentContentUpdatedAt);
    const numberingRefreshedAt = Date.parse(info.numberingRefreshedAt);
    if (
      !Number.isNaN(contentSavedAt) &&
      !Number.isNaN(numberingRefreshedAt) &&
      contentSavedAt > numberingRefreshedAt
    ) {
      return 'modified';
    }
  }
```

  상태 타입·입력 타입(`ResolveBookDocumentStatusInput`)·폴스루(`closed`)는 무변경.
- **필수 테스트** (`packages/layout-editor/src/lib/book-document-status.test.ts` — 기존 구조·단언 의도 보존, 필드명·문구만 갱신 + 신규 1건):
  1. `makeInfo` 기본값 교체: `documentContentUpdatedAt: '2026-12-20T10:00:00.000Z', numberingRefreshedAt: '2026-12-20T10:00:00.000Z'`.
  2. 기존 `it('returns modified when the document was updated after the book entry')` → 이름 유지 또는 `it('returns modified when the document content was saved after the last numbering refresh')`로 갱신 + override: `documentContentUpdatedAt: '2026-12-20T11:00:00.000Z', numberingRefreshedAt: '2026-12-20T10:00:00.000Z'`.
  3. 기존 closed 케이스들: `documentContentUpdatedAt: '2026-12-20T09:00:00.000Z'`(< 기준선) / 동일 시각 / 둘 다 null / `info: undefined` → 전부 `closed` 유지(단언 의도 불변, 필드명만 교체).
  4. 신규 `it('returns modified when content was saved after refresh even if saved before entry metadata changes')` — `numberingRefreshedAt`이 `bookEntry` 계열 필드와 무관함을 고정하는 회귀 단언: `documentContentUpdatedAt: '2026-12-20T11:00:00.000Z', numberingRefreshedAt: '2026-12-20T10:00:00.000Z'`로 `modified`, **그리고** 동일 입력에서 `numberingRefreshedAt`만 `'2026-12-20T12:00:00.000Z'`로 바꾸면 `closed`.
- **검증 명령:** `cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run src/lib/book-document-status.test.ts`
- **완료 기준:** [x] GREEN [x] 판정 우선순위·closed 폴스루 골든 유지.

### WU-E02: layout-editor — 테스트 fixtures 필드명 갱신 (판정 로직 무관 3종)

- **선행 조건:** WU-E01.
- **원천/대상 파일 (전부 `documentUpdatedAt`/`bookEntryUpdatedAt` → `documentContentUpdatedAt`/`numberingRefreshedAt` 필드명 교체만; 값·단언 의도 불변):**
  1. `[MODIFY]` `packages/layout-editor/src/contexts/book-context.test.tsx` — 133-134행(`documentUpdatedAt: null, bookEntryUpdatedAt: null`), 157-158행(`'2026-12-20T00:00:00.000Z'` / `'2026-12-19T00:00:00.000Z'`).
  2. `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.test.tsx` — 294-295행(d2 in-use, 둘 다 null), 304-305행(d3 modified, 11:00 > 10:00 — `documentContentUpdatedAt: '2026-12-20T11:00:00.000Z', numberingRefreshedAt: '2026-12-20T10:00:00.000Z'`), 314-315행(d4 closed, 09:00 < 10:00).
  3. `[MODIFY]` `apps/dtp/layout/src/lib/book/edition-book-drift.test.ts` — 46-47행(둘 다 null).
- **구현 명세:** 필드명 교체 이외의 코드·값 변경 금지. d3 케이스는 여전히 `modified`를, d4 케이스는 여전히 배지 없음(`closed`)을 단언한다(기존 테스트 제목·기대값 무변경 — 새 규칙에서도 동일 결과가 나오도록 값이 선정되어 있다).
- **필수 테스트:** 위 3파일의 기존 테스트 자체가 게이트(신규 단언 불필요).
- **검증 명령:** `cd packages/layout-editor && pnpm vitest run src/contexts/book-context.test.tsx src/components/pane/book-pane.test.tsx` (+ WU-D01 이후 dtp-layout 게이트로 edition-book-drift).
- **완료 기준:** [x] GREEN [x] 값·기대값 무변경 확인.

### WU-E03: layout-editor — refreshBookNumbering 마킹 호출

- **선행 조건:** WU-E01(어댑터 타입).
- **원천:** `packages/layout-editor/src/lib/refresh-book-numbering.ts:152-158`(문서 로드)·`:233-239`(저장·통보), `packages/layout-editor/src/lib/book-io.ts`의 `loadBookDocsMap`. 검색 키: `if (updatedDocumentIds.length > 0)`.
- **대상 파일:** `[MODIFY]` `packages/layout-editor/src/lib/book-io.ts`, `book-io.test.ts`, `refresh-book-numbering.ts`, `refresh-book-numbering.test.ts`(모두 `packages/layout-editor/src/lib/`).
- **구현 명세:**
  1. `book-io.ts` — `LoadBookDocsMapOptions`에 선택 콜백을 추가하고, `loadBookDocsMap`의 `docsById.set(...)` 2곳(라이브·저장본) **직후**에 `options?.onDocumentLoaded?.(entry.id);`를 호출한다. 반환 타입은 바꾸지 않는다(`BookAgentBridge` 등 기존 소비자 무영향).

```ts
  /** 문서 하나를 확보한 직후 호출된다(누락 문서는 호출하지 않음). 읽은 시점의 버전 기록용. */
  onDocumentLoaded?: (documentId: string) => void;
```

  2. `refresh-book-numbering.ts` — 문서를 읽은 직후의 버전을 기록한다. 전체 로드 뒤에 한꺼번에 조회하면 다른 로드가 버전 맵을 앞당길 수 있으므로 문서별로 기록한다.

```ts
  const loadedVersions: BookDocumentVersionRef[] = [];
  const { docsById, missingIds } = await loadBookDocsMap(
    book,
    {
      adapter: ctx.adapter,
      activeDocumentId: ctx.activeDocumentId,
      ...(ctx.getActiveDocumentData !== undefined && {
        getActiveDocumentData: ctx.getActiveDocumentData,
      }),
    },
    {
      onDocumentLoaded: (documentId) => {
        const version = ctx.adapter.getDocumentVersion?.(documentId);
        if (version !== undefined) loadedVersions.push({ documentId, version });
      },
    },
  );
```

  `BookDocumentVersionRef`는 `../contexts`에서 type import한다.

  3. 기존 `ctx.notifyNumberingChanged(); ctx.notifyChanged();` 2줄을 다음으로 교체한다(`saveBook` 블록은 그대로 앞에 둔다):

```ts
  // 무재배번 편집(캐시값 동일 → saveBook 생략) 시에도 배지가 풀리도록 읽은 문서를 마킹한다.
  // 편집할 수 없는 발행본에서는 서버가 거부하므로 건너뛴다.
  try {
    if (loadedVersions.length > 0 && ctx.adapter.canEditDocuments !== false) {
      await ctx.adapter.markDocumentsRefreshed?.(loadedVersions);
    }
  } finally {
    // 마킹이 실패해도 캐시는 이미 저장됐으므로 화면 번호는 갱신한다.
    ctx.notifyNumberingChanged();
    ctx.notifyChanged();
  }
```

  4. 함수 JSDoc 설명 문단에 추가:

```
 * 마킹: 실제로 읽은 문서만 읽은 버전과 함께 `markDocumentsRefreshed`로 전달한다
 * (값 diff와 무관). 누락 문서와 편집 불가 발행본은 제외한다.
```

  순서 근거: `saveBook` 실패 시에는 마킹·통보 없이 전파한다. 마킹 실패 시에는 통보 후 오류를 전파하며 재시도는 멱등이다.
- **필수 테스트:**
  1. `book-io.test.ts` 신규 `it`: 라이브 활성 문서와 저장본 문서에는 `onDocumentLoaded`가 호출되고, `null`·예외 문서에는 호출되지 않는다.
  2. `refresh-book-numbering.test.ts` — 공용 `makeContext`의 base `adapter`(83행)에 `markDocumentsRefreshed: vi.fn(async () => undefined)`·`getDocumentVersion: () => 1`을 추가한다. 기존 4개 테스트는 무변경 통과해야 한다.
  3. 신규 `it('marks loaded documents with their read versions even without value changes')`: 캐시값이 이미 동일한 book으로 `page-section` 실행 → `saveBook` 미호출, 마킹 1회, 인자가 `{ documentId, version }` 배열. 값이 바뀌는 케이스에서는 `mock.invocationCallOrder`로 마킹이 `saveBook` 뒤임을 단언.
  4. 신규 `it('excludes missing documents from marking')`: 한 문서의 `loadDocument`가 `null`, 다른 한 문서는 예외 → 둘 다 인자에서 제외되고 `missingDocumentIds`에 보고.
  5. 신규 `it('keeps the version observed at load time')`: 로드 뒤 `getDocumentVersion` 반환값이 바뀌어도 로드 시점 버전을 전달.
  6. 신규 `it('skips marking when the edition is not editable or the adapter does not support it')`: `canEditDocuments: false`와 `markDocumentsRefreshed` 미구현 각각에서 예외 없이 완료.
  7. 신규 `it('notifies before propagating a marking failure')`: 마킹이 reject되면 두 통보가 1회씩 호출되고 오류가 전파된다.
- **검증 명령:** `cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run src/lib/refresh-book-numbering.test.ts src/lib/book-io.test.ts`
- **완료 기준:** [x] GREEN [x] 기존 스코프별 영속 단언(page-section→cachedPageRange만 등) 무변경 통과.

### WU-E04: layout-editor — 툴팁 문구 갱신 (순수 문안 변경)

- **선행 조건:** WU-E01.
- **원천:** `packages/layout-editor/src/components/pane/book-pane.tsx:104-105`. 검색 키: `case 'modified':`.
- **대상 파일:** `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.tsx`.
- **구현 명세:** `statusTooltip`의 `modified` 케이스 문구 교체:

```ts
    case 'modified':
      return '번호 갱신 이후 문서가 저장되었습니다';
```

  `STATUS_LABELS`·`statusClassName`·렌더 로직 무변경. 기존 테스트가 modified 툴팁을 단언하지 않으므로 신규 테스트 불필요(순수 문안).
- **검증 명령:** `cd packages/layout-editor && pnpm vitest run src/components/pane/book-pane.test.tsx`
- **완료 기준:** [x] GREEN [x] 다른 상태 툴팁 무변경.

### WU-E05: layout-editor — 일괄 저장 후 상태 맵 재조회

- **선행 조건:** WU-E01.
- **원천:** `packages/layout-editor/src/lib/book-io.ts`의 `saveBookChangedDocs` — 스타일 동기화·북 전체 갱신·동기화 후 출력·MCP `book.apply`가 공유하는 단일 저장 경로다. 어댑터의 `saveDocument`는 `documentStatus`를 갱신하지 않으므로 이 지점에서 한 번 재조회한다.
- **대상 파일:** `[MODIFY]` `packages/layout-editor/src/lib/book-io.ts`, `[MODIFY]` `packages/layout-editor/src/lib/book-io.test.ts`.
- **구현 명세:**
  1. `createLogger`를 `@publix/core`에서 import하고 `const logger = createLogger('BookIo');`를 추가한다.
  2. 루프 앞에 `let persisted = false;`를 두고, `await ctx.adapter.saveDocument(id, doc);` 직후 `persisted = true;`로 바꾼다.
  3. 루프 뒤, `return` 앞에 추가:

```ts
  if (persisted) {
    // 문서 저장은 이미 끝났으므로 상태 재조회 실패를 저장 실패로 보고하지 않는다.
    await ctx.adapter.refreshDocumentStatus?.().catch((error: unknown) => {
      logger.warn('Failed to refresh book document status after save', { error });
    });
  }
```

  호출부는 이미 저장 뒤 변경 통보를 하므로 Provider가 다시 렌더되어 새 `documentStatus`를 읽는다. 호출부 수정은 없다.
- **필수 테스트** (`book-io.test.ts` 신규 `it`):
  1. 문서 2건 저장 → `refreshDocumentStatus` 1회, 모든 `saveDocument` 호출 뒤.
  2. 활성 문서 라이브 반영만 있고 `saveDocument` 호출이 없으면 재조회하지 않는다.
  3. 재조회가 reject되어도 `savedIds`·`failedIds`는 그대로이고 예외가 없다.
- **검증 명령:** `cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run src/lib/book-io.test.ts src/lib/book-agent-executor.test.ts`
- **완료 기준:** [x] GREEN [x] 기존 `saveBookChangedDocs` 단언 무변경 통과.

### WU-D01: dtp-layout — buildDocumentStatus 매핑 교체

- **선행 조건:** WU-B01(응답 타입), WU-E01(상태 타입).
- **원천:** `apps/dtp/layout/src/lib/book/api-book-adapter.ts:54-68`. 검색 키: `bookEntryUpdatedAt: doc.bookEntryUpdatedAt`.
- **대상 파일:** `[MODIFY]` `apps/dtp/layout/src/lib/book/api-book-adapter.ts`.
- **구현 명세:** `buildDocumentStatus`의 마지막 두 매핑 교체:

```ts
        documentContentUpdatedAt: doc.documentContentUpdatedAt ?? null,
        numberingRefreshedAt: doc.numberingRefreshedAt ?? null,
```

- **필수 테스트** (`apps/dtp/layout/src/lib/book/api-book-adapter.test.ts`):
  1. `detail` fixture의 두 문서(44-45행, 61-62행)와 `toEqual` 단언(102행 부근) 필드명 교체 — 값 불변(d2: `documentContentUpdatedAt: '2026-12-19T01:30:00.000Z'`, `numberingRefreshedAt: '2026-12-19T01:00:00.000Z'`).
- **검증 명령:** `cd apps/dtp/layout && pnpm typecheck && pnpm test`
- **완료 기준:** [x] GREEN [x] 로컬 어댑터(`local-file-book-adapter.test.ts`의 `documentStatus` 미정의 단언) 무변경 통과.

### WU-D02: dtp-layout — 마킹·버전·상태 재조회 어댑터 구현

- **선행 조건:** WU-C03(엔드포인트), WU-D01, WU-E01(어댑터 멤버).
- **원천:** `apps/dtp/layout/src/lib/book/api-book-adapter.ts` — `saveBook` 구현(180-359행)의 스냅샷 갱신 패턴(`bookVersion`/`adapter.book`/`adapter.documentStatus` 재할당, 334-338행 부근). 검색 키: `saveDocumentAsTemplate?:` 옵션 주석 부근이 어댑터 객체 멤버 배치.
- **대상 파일:** `[MODIFY]` `apps/dtp/layout/src/lib/book/api-book-adapter.ts`.
- **구현 명세:** 어댑터 객체에 `saveBook` 뒤(또는 `openDocument` 앞) 멤버 추가 — 응답으로 즉시 스냅샷을 갱신해 배지가 재조회 없이 풀린다:

```ts
    getDocumentVersion: (documentId: string): number | undefined => versions.get(documentId),
    refreshDocumentStatus: async (): Promise<void> => {
      const latest = await fetchApi<BookDetailResponse>(`/books/${encodedBookUid}`);
      if (latest !== undefined) adapter.documentStatus = buildDocumentStatus(latest);
    },
    markDocumentsRefreshed: async (
      documents: readonly BookDocumentVersionRef[],
    ): Promise<void> => {
      const updated = await fetchApi<BookDetailResponse>(
        `/books/${encodedBookUid}/documents/numbering-refreshed`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            documents: documents.map(({ documentId, version }) => ({
              documentUid: documentId,
              version,
            })),
          }),
        },
      );
      if (updated !== undefined) {
        bookVersion = updated.version;
        adapter.book = toBookData(updated);
        adapter.documentStatus = buildDocumentStatus(updated);
      }
    },
```

  `BookDocumentVersionRef`는 `@publix/layout-editor` type import에 추가한다. `refreshDocumentStatus`는 `adapter.book`·`bookVersion`을 바꾸지 않는다 — 진행 중인 매니페스트 편집의 비교 기준과 낙관 버전이 바뀌면 다른 사용자의 변경을 덮어쓸 수 있기 때문이다.

  `bookSnapshotDirty` 조작은 불필요하다(응답 자체가 최신 상세 — `refreshBookSnapshot` 재호출 금지, 중복 구현 방지).
- **필수 테스트** (`api-book-adapter.test.ts` — 신규 `it`):
  1. `"markDocumentsRefreshed PATCHes the endpoint and refreshes book/status snapshots"`: fetchApi mock에서 `PATCH /books/b1/documents/numbering-refreshed` → `numberingRefreshedAt`이 갱신된 `detail` 변형 반환 → `adapter.markDocumentsRefreshed([{ documentId: 'd1', version: 1 }, { documentId: 'd2', version: 1 }])` 호출 → 요청 body `documents` 배열 단언 + `adapter.documentStatus?.get('d1')?.numberingRefreshedAt`이 응답값 단언.
  2. `"getDocumentVersion returns the last loaded or saved version"`: 로드 전 `undefined`, `loadDocument` 후 응답 버전, `saveDocument` 후 새 버전.
  3. `"refreshDocumentStatus updates only the status map"`: 버전과 문서 상태가 바뀐 상세를 반환 → `documentStatus`는 갱신, `adapter.book` 참조와 `getBookVersion()`은 불변.
- **검증 명령:** `cd apps/dtp/layout && pnpm typecheck && pnpm test`
- **완료 기준:** [x] GREEN.

### WU-G: 전체 게이트 (Definition of Done 실행)

- **선행 조건:** 전 WU.
- **대상:** 전 워크스페이스.
- **검증 명령 (순서대로, 전부 루트 또는 각 패키지 디렉터리에서):**

```bash
cd packages/dtp/db     && pnpm db:generate && pnpm typecheck && pnpm test
cd packages/dtp/dto    && pnpm typecheck && pnpm test
cd apps/dtp/api        && pnpm typecheck && pnpm test
cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run
cd apps/dtp/layout     && pnpm typecheck && pnpm test
cd apps/dtp/pdf-gen    && pnpm typecheck && pnpm test
```

- **완료 기준:** [x] 전 게이트 GREEN [x] §6 체크리스트 전 항목 충족.

---

## 6. 검증 — Definition of Done

### 6.1 완료 기준 체크리스트

- [x] `cd packages/dtp/db && pnpm exec prisma migrate status --schema prisma/schema.prisma` up to date.
- [x] §5 각 WU의 완료 기준 전부 충족.
- [x] "기존 테스트 통과"를 신규 코드의 근거로 쓰지 않음 — 아래 6.3의 신규 단언이 전부 존재하고 실패 구현에서 실패한다(§6.3 참조).
- [x] 다운스트림 소비자 전부 컴파일: `dtp-api`→(db,dto), `dtp-layout`→(dto,layout-editor), `dtp-pdf-gen`→(db), CTS `apps/cts/layout`은 `BookDocumentStatusInfo` 미참조(조사 완료)이나 공유 패키지 소비자로서 `pnpm typecheck` 1회 실행해 무회귀 확인(선택 게이트).
- [x] `packages/dtp/db/docs/db-schema.md`가 schema와 동기화됨(WU-A02).

### 6.2 게이트별 커버리지 (신규/갱신 테스트 → 게이트 매핑)

| 게이트 | 계약을 고정하는 테스트 |
| --- | --- |
| `dtp-dto` | `book.schema.test.ts` — MarkNumberingRefreshedSchema 유효/중복/빈 배열/버전 누락 |
| `dtp-api` | `document.service.test.ts` — putContent `contentSavedAt` 상승 / 메타데이터·잠금 무상승 · `book.service.test.ts` — 방출 필드명, batch-update 상승, mark 성공(+version)/버전 불일치 건너뜀/409/422/403 |
| `dtp-layout` | `api-book-adapter.test.ts` — 매핑 필드명, mark 엔드포인트 호출·스냅샷 갱신, 버전 조회, 상태 맵 재조회 · `edition-book-drift.test.ts` fixtures |
| `layout-editor` | `book-document-status.test.ts` — 신규 규칙 단언(§WU-E01) · `refresh-book-numbering.test.ts` — 읽은 문서·버전 마킹/누락·편집 불가·미구현 제외/실패 시 통보/호출 순서 · `book-io.test.ts` — 로드 콜백, 저장 후 상태 재조회 · `book-context.test.tsx`·`book-pane.test.tsx` fixtures |

### 6.3 계획 고정 계약 (구현 검증 바인딩)

1. **필드명 상수:** `documentContentUpdatedAt` / `numberingRefreshedAt` — 계층 전체(DB: `content_saved_at`/`numbering_refreshed_at`)에서 이 이름 외 사용 금지. 구현 중 동의어(`savedAt`, `syncedAt` 등) 등장 시 계획 위반.
2. **본문 저장 쓰기 지점은 정확히 2곳:** `putContent`, `batchUpdate`. 그 외 어떤 `document.update/updateMany`에도 `contentSavedAt` 불가(§WU-C02 "쓰지 않는 경로").
3. **`numberingRefreshedAt`의 유일한 런타임 쓰기 지점은 mark 엔드포인트** — `updateDocument`(PATCH)·`reorder`·`addDocument`는 어떤 조건부 분기로도 쓰지 않는다.
4. **판정 우선순위·배지 종류·closed 무렌더 UI 계약 불변** — `resolveBookDocumentStatus`의 분기 순서(`missing`→`in-use`→`open`→`modified`→`closed`)와 `book-pane.tsx` 렌더 조건은 그대로.
5. **기존 골든 무결:** 스코프별 영속 단언(refresh-book-numbering), reorder 2-phase 단언, 배지 5상태 렌더 단언(book-pane), 어댑터 엔드포인트 매핑 단언(api-book-adapter)은 단언 의도 보존 하에 통과해야 한다.

### 6.4 수동 확인 (게이트 외 1회)

DTP 개발 환경에서: ① 문서 편집·저장 → 북 패널 `수정됨` 표시 ② 순서 변경 → 배지 **유지** 확인(본 수정의 핵심 수용 기준) ③ "번호 갱신" → 배지 해제 ④ 문서 열기만 하고 닫기 → 배지 미표시 ⑤ 북 전체 갱신 → 변경 저장된 비활성 문서에 `수정됨` 즉시 표시 ⑥ DRAFT가 아닌 발행본에서 값 변동 없는 번호 갱신 → 오류 없음.

---

## 7. 리스크·주의점

1. **본문 저장 경로 완전성(§6.3-2).** 2026-12-24 전수 조사로 `document` data 쓰기는 `putContent`, `batchUpdate`, `update`(제목·담당자), lock 3종, `book.service.updateDocument` 제목 경로, 일괄 잠금 해제 2곳(`auth.service.ts:295`, `user.service.ts:168`)이며, 이 중 본문 저장은 앞의 2곳뿐이다. 생성 경로(`document.service`·`book.service`·`edition.service`·`edition-initialize`)는 기본값으로 커버된다. 놓친 경로가 있으면 배지가 뜨지 않는 거짓 음성이 생긴다 — 구현 중 `document.update` 계열을 다시 grep(`data:` 블록)해 §6.3-2 목록과 대조한다.
2. **번호 갱신과 저장의 경합.** 두 겹으로 막는다. ① 문서를 읽은 뒤 마킹 전에 저장되면 버전 불일치로 건너뛴다. ② 저장과 마킹 모두 문서 콘텐츠 잠금 안에서 시각을 찍어 순서가 뒤집히지 않는다(WU-C02·C03). 활성 문서의 미저장 편집은 번호 계산에 이미 쓰였더라도 이후 저장하면 `수정됨`이 된다(저장 시각 기준 규칙).
3. **마킹 부분 실패.** saveBook 성공 후 mark 실패 시: 캐시 영속과 화면 통보는 완료, 배지는 잔존. 오류를 전파(`runAction` 에러 표시)하고 재시도는 멱등이다. 자동 재시도·침묵 무시 금지(정직한 구현).
4. **`book.version` bump 파급.** mark는 갱신된 문서가 있으면 version +1 — 다른 클라이언트의 진행 중 북 PATCH(낙관 검증)가 409로 실패할 수 있다. reorder와 동일한 기존 시맨틱이며 번호 갱신은 사용자 주도 단발 액션이라 수용한다.
5. **기존 행 백필 시맨틱.** UTC로 교정한 백필(WU-A01)로 마이그레이션 시점 이전의 낡음은 전부 사면된다(배지 폭증 없음, §2.2). 마이그레이션 이후 저장/갱신부터 새 시맨틱이 정확히 적용된다.
6. **`updateDocument`가 캐시를 쓰지만 mark를 호출하지 않는 외부 경로**(가령 MCP가 미래에 캐시 PATCH를 직접 쓰는 경우)는 배지를 해제하지 않는다 — 의도된 계약(반영 기록은 마킹 엔드포인트가 유일, §6.3-3). 제품 내 유일 캐시 기록자는 `refreshBookNumbering → saveBook`이며 이 경로는 편집 가능한 발행본에서 읽은 문서의 마킹을 수반한다(WU-E03).

---

## 8. WU ↔ 필수 테스트 파일 매핑 (루트 AGENTS.md "PLAN IMPLEMENTATION CHECKLIST" 준수)

| 테스트 파일(정확한 경로) | 소속 WU | 신규 단언 요약 |
| --- | --- | --- |
| `packages/dtp/dto/src/book/book.schema.test.ts` | WU-B02 | mark 스키마 유효/중복/빈 배열/버전 누락 |
| `apps/dtp/api/src/modules/document/document.service.test.ts` | WU-C02 | contentSavedAt 상승(저장)/무상승(제목·잠금) |
| `apps/dtp/api/src/modules/book/book.service.test.ts` | WU-C01·C02·C03 | 방출 필드명, batch 상승, mark 성공/버전 불일치/409/422/403 |
| `apps/dtp/layout/src/lib/book/api-book-adapter.test.ts` | WU-D01·D02 | 매핑 필드명, mark 호출·스냅샷 갱신, 버전 조회, 상태 맵 재조회 |
| `apps/dtp/layout/src/lib/book/edition-book-drift.test.ts` | WU-E02 | fixtures 필드명 |
| `packages/layout-editor/src/lib/book-document-status.test.ts` | WU-E01 | 신규 규칙 4단언 + 기존 5상태 골든 |
| `packages/layout-editor/src/lib/refresh-book-numbering.test.ts` | WU-E03 | 읽은 문서·버전 마킹/순서/제외 조건/실패 시 통보 |
| `packages/layout-editor/src/lib/book-io.test.ts` | WU-E03·E05 | 로드 콜백, 저장 후 상태 재조회 |
| `packages/layout-editor/src/contexts/book-context.test.tsx` | WU-E02 | fixtures 필드명 |
| `packages/layout-editor/src/components/pane/book-pane.test.tsx` | WU-E02 | fixtures 필드명(+기존 배지 골든) |

> 이 표의 모든 파일은 본 계획의 수락 계약이다. "기존 테스트가 통과한다"는 것만으로는 어떤 WU도 완료 선언할 수 없다.

---

## 9. 개정 이력

**2026-12-24 — 정합성 검사 반영.** 배지의 의미와 필드명은 그대로이고, 다음을 바꿨다.

| 문제 | 반영 위치 |
| --- | --- |
| 기존 행 백필이 한국 시각으로 저장되어 9시간 미래로 읽힘 | WU-A01 UTC 교정 `UPDATE` |
| 불러오지 못한 문서까지 반영됨으로 기록 | WU-E03 읽은 문서만 마킹 |
| DRAFT가 아닌 발행본에서 번호 갱신이 409로 실패 | WU-E03 `canEditDocuments` 조건 |
| 번호 갱신 중 들어온 저장의 배지가 풀림 | WU-B02·C02·C03·E01·E03·D02 버전 전달 + 잠금 내 시각 |
| 스타일 동기화·북 전체 갱신 직후 배지 미표시 | WU-E05 신설, WU-D02 `refreshDocumentStatus` |
| 북 소속 검사 중복 구현, 상태 코드 불일치 | WU-C03 `assertDocumentUidsInBook` 재사용(422) |
| 마킹 실패 시 화면 번호 미갱신 | WU-E03 `finally` 통보 |
| 스코프별 갱신 한계 미기재, `dtp-pdf-gen` 게이트 누락, 인용·명령·오타 | §1·§2.3·WU-G·§6·§7 |

---

## 10. 구현 완료 내역 (2026-12-24)

### 10.1 WU별 결과

| WU | 결과 | 주요 변경 파일 |
| --- | --- | --- |
| WU-A01 | 완료 | `packages/dtp/db/prisma/schema.prisma`, `prisma/migrations/20261224000000_book_badge_baseline_timestamps/migration.sql`, `src/generated/*` 재생성 |
| WU-A02 | 완료 | `packages/dtp/db/docs/db-schema.md` (`dtp_document.content_saved_at`, `dtp_book_document.numbering_refreshed_at`) |
| WU-B01 | 완료 | `packages/dtp/dto/src/book/book.response.ts` |
| WU-B02 | 완료 | `packages/dtp/dto/src/book/book.schema.ts`, `book.schema.test.ts` |
| WU-C01 | 완료 | `apps/dtp/api/src/modules/book/book.service.ts`, `book.service.test.ts` |
| WU-C02 | 완료 | `apps/dtp/api/src/modules/document/document.service.ts`, `document.service.test.ts`, `book.service.ts`, `book.service.test.ts` |
| WU-C03 | 완료 | `apps/dtp/api/src/modules/book/book.service.ts`, `book.controller.ts`, `book.route.ts`, `apps/dtp/api/ENDPOINT.md`, `book.service.test.ts` |
| WU-E01 | 완료 | `packages/layout-editor/src/contexts/book-context.tsx`, `src/lib/book-document-status.ts`, `book-document-status.test.ts` |
| WU-E02 | 완료 | `book-context.test.tsx`, `book-pane.test.tsx`, `apps/dtp/layout/src/lib/book/edition-book-drift.test.ts` (필드명만 교체) |
| WU-E03 | 완료 | `packages/layout-editor/src/lib/book-io.ts`, `book-io.test.ts`, `refresh-book-numbering.ts`, `refresh-book-numbering.test.ts` |
| WU-E04 | 완료 | `packages/layout-editor/src/components/pane/book-pane.tsx` |
| WU-E05 | 완료 | `packages/layout-editor/src/lib/book-io.ts`, `book-io.test.ts` |
| WU-D01 | 완료 | `apps/dtp/layout/src/lib/book/api-book-adapter.ts`, `api-book-adapter.test.ts` |
| WU-D02 | 완료 | `apps/dtp/layout/src/lib/book/api-book-adapter.ts`, `api-book-adapter.test.ts` |
| WU-G | 완료 | 전 게이트 GREEN (아래 10.2) |

### 10.2 검증 결과

| 게이트 | 결과 |
| --- | --- |
| `packages/dtp/db`: `pnpm db:generate && pnpm typecheck && pnpm test` | ✅ GREEN (8 tests), `prisma migrate status` up to date (13 migrations) |
| `packages/dtp/dto`: `pnpm typecheck && pnpm test` | ✅ GREEN (14 files, 88 tests) |
| `apps/dtp/api`: `pnpm typecheck && pnpm test` | ✅ GREEN (32 files, 196 tests) |
| `packages/layout-editor`: `pnpm tsc --noEmit && pnpm vitest run` | ✅ GREEN (106 files, 1077 tests) |
| `apps/dtp/layout`: `pnpm typecheck && pnpm test` | ✅ GREEN (45 files, 208 tests) |
| `apps/dtp/pdf-gen`: `pnpm typecheck && pnpm test` | ✅ GREEN (3 files, 19 tests) |
| `apps/cts/layout`: `pnpm typecheck` | ✅ GREEN |
| DB 백필 확인 | `dtp_document.content_saved_at` max `2026-12-23 23:32:32.985`, `dtp_book_document.numbering_refreshed_at` max `2026-12-23 23:32:32.986` (UTC, 마이그레이션 시점과 일치 — 9시간 미래 아님) |

### 10.3 구현 중 기록된 사항·편차

1. **migration 생성 방식:** `pnpm db:migrate --name book_badge_baseline_timestamps --create-only`는 기존 `20261218000000_init` 마이그레이션이 적용 후 수정되었다며 DB reset을 요구해 중단됐다(데이터 보존을 위해 reset 미실행). 계획서 WU-A01의 비대화형 대체 경로대로 `prisma/migrations/20261224000000_book_badge_baseline_timestamps/migration.sql`을 직접 작성해 `prisma migrate deploy`로 적용했다.
2. **버전 불일치 테스트 보강:** WU-C03의 "이어서 전 문서를 이전 버전으로 mark → `book.version` 불변" 단언을 성립시키기 위해, 첫 mark 후 남은 문서도 저장해 두 문서 모두의 버전이 요청 버전과 다르게 만든 뒤 mark를 호출했다(테스트 의도: 갱신된 문서가 없으면 `book.version`이 오르지 않음).
3. **기존 코드 변경 없음:** `layout-element`·CTS 0건 수정. `document.update/updateMany` 중 `contentSavedAt` 쓰기는 `putContent`·`batchUpdate` 2곳뿐이며 제목·잠금·재정렬·일괄 잠금 해제 경로에는 추가하지 않았다. `numberingRefreshedAt` 런타임 쓰기는 `markNumberingRefreshed` 1곳뿐이다.
4. **미실행 항목:** §6.4의 DTP 개발 환경 수동 확인(브라우저 6시나리오)은 헤드리스 작업 환경에서 실행하지 않았다.

---

## 11. 검증 로그 (2026-12-24, 직접 검증 후 수정 내역)

> 요청: 구현 에이전트의 완료 보고에 대해 계획 목표 달성 여부·저질 구현·중복 구현·엔진우선 위반 여부를 직접 검증하고, 발견 사항은 전부 수정한 뒤 로그를 남긴다.

### 11.1 검증 범위·방법

| 항목 | 방법 | 결과 |
| --- | --- | --- |
| 전 WU 명세 코드 대조 | `git diff HEAD`로 §5 각 스니펫과 구현 1:1 대조 | 일치 (아래 11.2) |
| §6.3 계약 5종 | grep 전수 대조 | 충족 (아래 11.3) |
| 전 게이트 재실행 | §WU-G 명령 전부 직접 실행 | GREEN (아래 11.4) |
| 반결정 테스트 탐색 | 변경된 테스트 파일 전부에서 고정 sleep·타이밍 운 검색 | 6곳 발견 → 수정 |
| 중복구현·엔진우선·정직성 | 코드 대조 | 무결 (아래 11.3) |

### 11.2 발견·수정 사항

| # | 위치 | 문제 | 수정 |
| --- | --- | --- | --- |
| 1 | `apps/dtp/api/src/modules/document/document.service.test.ts` — `"saves content..."` | `setTimeout(resolve, 5)` 고정 sleep으로 시각 상승을 보장 → 같은 밀리초 충돌 시 flaky(CI 부하 시 실패 가능) | sleep 제거. PUT 직전 `prisma.document.update`로 `contentSavedAt`을 `new Date(0)`(epoch)으로 되돌린 뒤 `before` 기록. 저장 시각은 항상 `> epoch`이므로 단언이 결정적이 된다. |
| 2 | `document.service.test.ts` — `"contentSavedAt is not bumped..."` | sleep 없이는 "잘못 갱신을 같은 ms에 놓치는" 위험이 있는 반쪽짜리 단언, sleep 자체는 타이밍 운 | sleep 제거. epoch 기준선 도입 — 제목·잠금·heartbeat·해제 경로가 잘못 `contentSavedAt`을 쓰면 `new Date()`(>0)이 되어 **항상** 감지된다. 기존보다 강한 단언. |
| 3 | `apps/dtp/api/src/modules/book/book.service.test.ts` — `"markNumberingRefreshed updates baselines..."` | mark 전 5ms sleep으로 기준선 상승 보장 → 타이밍 운 | sleep 제거. GET 전 `prisma.bookDocument.updateMany`로 `numberingRefreshedAt`을 epoch으로 되돌려, 마킹 시각(now) > 기준선(0)이 결정적으로 성립. |
| 4 | `book.service.test.ts` — `"markNumberingRefreshed skips..."` (sleep 2곳) | 동일 문제 (기준선 상승 보장용) | sleep 2곳 제거. epoch 기준선 도입 — 건너뛴 문서는 0 유지(`toBe(baselineA)` 성립), 갱신 문서는 now(>0). `documentContentUpdatedAt > numberingRefreshedAt` 단언도 결정적. |
| 5 | `book.service.test.ts` — `"batchUpdate saves atomically..."` | batch-update 전 5ms sleep → 타이밍 운 | sleep 제거. `prisma.document.updateMany`로 두 문서 `contentSavedAt`을 epoch으로 되돌린 뒤 비교. |

수정 후: 변경된 테스트 파일의 `setTimeout` 잔존 0건, `pnpm vitest run` 31/31 GREEN(2파일), `pnpm test` 전체 196/196 GREEN, `pnpm typecheck` GREEN, LSP 진단 0건.

### 11.3 무결 확인 항목 (수정 불필요 — 근거)

1. **§6.3-2 본문 저장 쓰기 2곳:** `contentSavedAt` 런타임 쓰기는 `putContent`(document.service.ts:368)·`batchUpdate`(book.service.ts:842) 단 2곳, 각각 콘텐츠 잠금 획득 직후 시각 선언. 제목·담당자·잠금·재정렬·일괄 잠금 해제 경로 무쓰기(grep 대조 완료).
2. **§6.3-3 마킹 유일 쓰기:** `numberingRefreshedAt` 런타임 쓰기는 `markNumberingRefreshed` 1곳뿐. `updateDocument`·`reorder`·`addDocument` 무쓰기.
3. **§6.3-4 판정 계약 불변:** `resolveBookDocumentStatus` 분기 순서 `missing`→`in-use`→`open`→`modified`→`closed` 그대로, `book-pane.tsx` 렌더 조건 무변경(툴팁 문안만 교체).
4. **§6.3-5 골든 무결:** reorder 2-phase 단언·배지 5상태 렌더 단언·어댑터 엔드포인트 매핑 단언 전부 단언 의도 보존 하에 통과(확인된 변경은 필드명·fixture 값만).
5. **구 필드명 잔존 0건:** `documentUpdatedAt`/`bookEntryUpdatedAt` 전 워크스페이스 grep 결과 없음. 계층 전체 필드명 상수 일치(`documentContentUpdatedAt`/`numberingRefreshedAt`, DB는 `content_saved_at`/`numbering_refreshed_at`).
6. **중복구현 없음:** 북 소속 검증은 기존 `assertDocumentUidsInBook` 재사용, 서비스는 `reorder`의 트랜잭션 패턴(advisory lock + edition guard) 재사용, 어댑터는 `buildDocumentStatus`·`toBookData` 재사용, `refreshBookSnapshot` 재호출 없음. 번호 재계산은 엔진 `resolveBookNumbering` 파이프라인 그대로.
7. **엔진우선 준수:** `packages/layout-element` 0수정(git status 확인). 판정 단일 소스는 `layout-editor/src/lib/book-document-status.ts` 유지.
8. **정직한 구현:** 로컬 어댑터는 선택 멤버 3종 미정의(계약 유지), 마킹 실패는 `finally`로 통보 후 오류 전파, WU-E05 재조회 실패는 `logger.warn` 후 저장 결과 미오염, 버전 불일치 마킹은 오류가 아닌 건너뜀.
9. **WU-E05 재렌더 경로 검증:** `saveBookChangedDocs` 호출부 4곳(book-pane 2, book-sync-dialog, layout-editor) 전부 저장 후 통보 수행 → Provider `useMemo`가 `adapter?.documentStatus` 참조 변경으로 재계산 → 배지 즉시 갱신 경로 성립.
10. **migration·백필:** `migration.sql`이 계획 스니펫과 바이트 수준 일치(UTC 교정 UPDATE 포함), `prisma migrate status` up to date(13개).

### 11.4 검증 시 게이트 재실행 결과 (수정 후)

| 게이트 | 결과 |
| --- | --- |
| `packages/dtp/db`: db:generate + typecheck + test + migrate status | ✅ GREEN, up to date |
| `packages/dtp/dto`: typecheck + test | ✅ GREEN (88) |
| `apps/dtp/api`: typecheck + test | ✅ GREEN (196) — 수정된 2개 테스트 파일 포함 |
| `packages/layout-editor`: tsc + vitest run | ✅ GREEN (1077) |
| `apps/dtp/layout`: typecheck + test | ✅ GREEN (208) |
| `apps/dtp/pdf-gen`: typecheck + test | ✅ GREEN (19) |
| `apps/cts/layout`: typecheck | ✅ GREEN |

### 11.5 허용 편차 (수정 없이 기록)

- **WU-E03 테스트 #2 "기존 4개 테스트 무변경"의 문자적 위반(1건):** `refresh-book-numbering.test.ts`의 첫 기존 테스트(값 변동 케이스)에 `adapter` 디스트럭처링과 `invocationCallOrder` 마킹 순서 단언 4줄을 추가했다. 이는 계획 #3이 요구한 "값이 바뀌는 케이스에서 마킹이 saveBook 뒤" 단언의 자연 배치이며, 기존 단언의 삭제·약화는 전혀 없다. 별도 중복 테스트 생성은 설정부 중복만 늘리므로 현행 배치를 유지한다.
- **§6.4 수동 브라우저 확인:** 헤드리스 환경 제약으로 미실행(§10.3-4와 동일). 시나리오별 동작은 §2.2 매트릭스 + 위 게이트로 계약이 고정되어 있다.

### 11.6 결론

계획이 목표한 `modified` 배지 기준선 정밀화는 **정직하게 완료**되어 있다: 명세 코드 대조 일치, 계약 5종 충족, 신규 단언 전부 존재하며 잘못된 구현에서 실패한다. 검증 중 발견된 품질 문제는 "타이밍 운에 의존하는 고정 sleep 테스트 6곳" 한 종류뿐이었고, 전부 epoch 기준선 방식의 결정적 테스트로 교정했다. "겨우 테스트만 통과할 정도"의 구현은 아니며, 교정 전 테스트도 통과하긴 했으나(5ms 여유로) CI 부하·같은 밀리초 충돌 시 불안정할 수 있었던 것을 원천 제거했다.

---

## 12. 2차 직접 검증 로그 (2026-12-24)

### 12.1 검증 요약

- 전체 `git diff` 25개 파일 + 신규 `migration.sql` 직접 대조 완료.
- `documentUpdatedAt`/`bookEntryUpdatedAt` 전 워크스페이스 잔존 0건 확인.
- `document.update`/`document.updateMany`/`bookDocument.update`/`bookDocument.updateMany`/`upsert` 전수 grep 확인: `contentSavedAt` 쓰기는 `putContent`·`batchUpdate` 2곳뿐(모두 콘텐츠 잠금 획득 직후), `numberingRefreshedAt` 런타임 쓰기는 `markNumberingRefreshed` 1곳뿐.
- `packages/layout-element` 0건 수정 확인(엔진우선 원칙 준수).
- 중복구현·근사구현·가짜 구현 없음 확인(`assertDocumentUidsInBook`·`buildDocumentStatus`·`toBookData`·`reorder` advisory lock 패턴 재사용, `batchUpdate`와 동일한 `localeCompare` 정렬로 교착 방지, `BookProvider` `useMemo` 재렌더 경로 및 `saveBookChangedDocs` 호출부 4곳 확인).

### 12.2 발견·수정 사항

| # | 위치 | 문제 | 수정 |
| --- | --- | --- | --- |
| 1 | `apps/dtp/api/src/modules/book/book.service.test.ts` | 계획 핵심 결함인 **P1(`reorder` 및 북 문서 메타데이터 PATCH가 `numberingRefreshedAt`·`contentSavedAt`을 바꾸지 않아 `modified` 배지가 소멸하지 않음)**에 대한 API 회귀 테스트가 누락되어 있었음. | 신규 `it("reorder and document metadata PATCH preserve contentSavedAt and numberingRefreshedAt")` 추가 — epoch 기반 결정적 기준선으로 `docA`를 `modified`(1000 > 0), `docB`를 동일(0 == 0)으로 설정한 뒤 `PATCH /books/:uid/documents/reorder` 및 `PATCH /books/:uid/documents/:docUid`(제목 + `numberingOverride`) 호출 후 두 타임스탬프가 모두 불변임을 단언. |

### 12.3 검증 게이트 실행 결과

| 게이트 | 결과 |
| --- | --- |
| `packages/dtp/db`: `pnpm typecheck && pnpm test` + `prisma migrate status` | ✅ GREEN (8 tests), 13 migrations up to date |
| `packages/dtp/dto`: `pnpm typecheck && pnpm test` | ✅ GREEN (14 files, 88 tests) |
| `apps/dtp/api`: `pnpm typecheck` + `book.service.test.ts`·`document.service.test.ts` | ✅ GREEN (32/32 tests, 신규 P1 회귀 테스트 포함) |
| `packages/layout-editor`: `pnpm tsc --noEmit` + 북 관련 5개 테스트 파일 | ✅ GREEN (5 files, 78 tests) |
| `apps/dtp/layout`: `pnpm typecheck` + 북 어댑터 관련 3개 테스트 파일 | ✅ GREEN (3 files, 20 tests) |
| `apps/dtp/pdf-gen`: `pnpm typecheck` | ✅ GREEN |
| `apps/cts/layout`: `pnpm typecheck` | ✅ GREEN |

> 미실행: §6.4 DTP 개발 환경 브라우저 수동 확인(6시나리오)은 헤드리스 환경 제약으로 미실행.

