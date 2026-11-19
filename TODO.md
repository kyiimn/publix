# publix — 점검 및 개선 과제 (TODO)

> **작성일:** 2026-08-05
> **대상:** publix 전체 솔루션 (신문사 조판 프로세스 웹 구현)
>
> **역할 범위:**
> - publix = 조판 시스템. 지면계획 → 조판/판짜기 → 광고편집 → PDF/TIFF 생성까지 담당.
> - 집배신(데스크 시스템)·광고영업 시스템 = 별도 프로젝트. API를 통해 자재를 publix으로 전달.
> - 현재 `apps/cts/api/modules/desk` 및 `apps/cts/layout/routes/desk` 는 임시/데모용 성격. 집배신 도입 시 대체/제거 대상.
>
> **인쇄 환경 전제:**
> - 한국 신문 인쇄 표준 = 윤전기(rotary press) + 옵셋(offset) + CTP.
> - 1 페이지 = 1 인쇄판. → 합판(Imposition) 불필요. 본 과제에서 제외.
>
> **스토리지 전제:**
> - `packages/cts/storage` 의 provider 패턴 사용. UID 기반 파일 접근.
> - 추후 `S3Provider` 등 클라우드 provider 추가 시 DB 스키마 변경 없이 provider 교체만으로 대응.
> - 따라서 Image/Ad 모델에 `filePath` 필드는 불필요. 본 과제에서 제외.

---

## 1. 점검 요약

### 1.1 구현 완료 영역 (양호)

| #   | 프로세스                   | 구현 위치                                            | 상태   | 비고                                                |
| --- | -------------------------- | ---------------------------------------------------- | ------ | --------------------------------------------------- |
| 1   | ASP 인프라 관리            | `apps/cts/system` (업체/사용자/부서/매체)              | 완전   | 시스템 관리자용 UI                                  |
| 2   | 신문사 관리(코드/자원)     | `apps/cts/layout` `/admin/*`                            | 완전   | 지면구조·폰트·색상·광고규격·지역·섹션·판·면·광고지역·출력설정·공휴일 |
| 3   | 인증/권한 (JWT + RBAC)     | `apps/cts/api` auth 모듈 + `layout-ui` auth-store          | 완전   | 역할: admin/planner/editor/ad/print-control         |
| 4   | 지면계획(주간/일일)        | `layout-ui` `/planner/*` + API                          | 완전   | 주간계획 템플릿 → 일일계획 자동 생성                 |
| 5   | 조판/판짜기 (7개 편집 모드) | `layout-ui` `/editor` + `packages/layout-element`       | 완전   | select/layout-edit/text-edit/draw-box/draw-title/draw-body/draw-image |
| 6   | 기사/이미지/광고 배치      | layout-editor place-gun + article/image/ad pane      | 완전   |                                                     |
| 7   | 광고편집                   | `layout-ui` `/ad-editor` + API                          | 완전   | 별도 role='ad' 에디터, batch 작업 지원               |
| 8   | 공정모니터링 + 전송        | `layout-ui` `/print-control/*` + API                    | 완전   | monitor(읽기) + sender(출력 배정, press/unpress)      |
| 9   | Press PDF (CMYK)           | `apps/pdf-gen` press 분기                               | 완전   | pdf-lib + WAN-IFRAnewspaper26v5.icc                 |
| 10  | Screen PDF (sRGB)          | `apps/pdf-gen` pdf 분기                                 | 완전   | Ghostscript pdfwrite, /ebook 프리셋                 |
| 11  | TIFF 분판 (C/M/Y/K, GRAY)  | `apps/pdf-gen` tiff 분기                                | 완전   | 1-bit G4, 1200 DPI, 100 LPI, 유클리드 스크리닝       |
| 12  | 이미지 처리                | `packages/imaging`                                     | 완전   | 클립패스 추출·마스크 렌더·색 변환                   |
| 13  | 레이아웃 엔진              | `packages/layout-element` + docs                       | 완전   | Web Components + React wrapper, 편집 모드 문서화 완료 |
| 14  | 스토리지 추상화            | `packages/cts/storage`                                     | 완전   | LocalStorageProvider + buildStoragePath, UID 기반 접근 |

### 1.2 제외 항목 (한국 환경·설계 특성상 불필요)

| 항목                  | 제외 사유                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------- |
| **합판 (Imposition)**   | 한국 윤전기+옵셋+CTP 환경에서 1페이지=1판. 합판 단계 자체가 존재하지 않음.                |
| **Image/Ad.filePath**   | `packages/cts/storage` provider 패턴으로 UID 기반 파일 접근. 클라우드 provider 확장 고려. 필드 불필요. |
| **집배신 워크플로우** | 기사/이미지/광고 집배·상태관리·승인체인·검색·마감·버전이력 = 별도 집배신 프로젝트 영역. publix은 자재 수신 후 조판 단계부터 담당. |

---

## 2. 개선 과제 (우선순위별)

### 2.1 P0 — 프로덕션 투입 차단 (Critical)

#### TODO-P0-1: FTP 전송 구현 (pdf-gen)

- **현상:** `apps/pdf-gen` 의 press/pdf/tiff 3개 분기 모두 `apps/pdf-gen/src/lib/output-target.ts` 에서 `type === 'FTP'` 분기를 stub 처리.
  - `press/press.ts:56` — `logger.log('FTP target not yet implemented, skipping', { uid: target.uid })`
  - `pdf/pdf.ts:47` — 동일
  - `tiff/tiff.ts:268` — 동일
- **영향:** 실제 인쇄소로의 파일 전송 불가. LOCAL 디렉토리에 파일만 생성되고 전송 단계가 생략됨. 프로덕션 환경에서 인쇄소 연계 불가.
- **구현 범위:**
  - [ ] `OutputTarget` 타입에 FTP 접속 정보(host, port, user, password, path, passive/active) 필드 추가 (현재 `type`/`filename`만 있음, `output-target.ts:9-18`)
  - [ ] `OutputInfo.pdfTarget`/`pressPdfTarget`/`tiffTarget` Json 스키마 표준화 (현재 opaque Json)
  - [ ] 공용 FTP 전송 모듈 생성 (`apps/pdf-gen/src/lib/ftp-transfer.ts`)
  - [ ] press/pdf/tiff 3개 분기의 FTP 브랜치에서 실제 전송 호출하도록 수정
  - [ ] 전송 실패 시 `PrintControl.status = ERROR` 처리 + 에러 메시지 저장
  - [ ] 전송 완료 시 파일 존재 확인(선택) + 로그 기록
- **관련 파일:** `apps/pdf-gen/src/lib/output-target.ts`, `apps/pdf-gen/src/press/press.ts`, `apps/pdf-gen/src/pdf/pdf.ts`, `apps/pdf-gen/src/tiff/tiff.ts`
- **의존성:** `OutputInfo` 스키마 확장(P0-4와 연동), system-ui 출력 설정 페이지(P1-ASP-1)에서 FTP 정보 관리
- **검증:** OutputInfo에 FTP target 설정 후 press/pdf/tiff 각각 전송 → 원격 서버에 파일 존재 확인, 실패 시 PrintControl.status = ERROR 확인

#### TODO-P0-2: 교정출력(Proof Print) 버튼 실구현

- **현상:** `apps/cts/layout/src/routes/editor.tsx` L521 "교정출력" 사이드바 버튼이 `noop` (L63)에 연결됨. 아무 동작 안 함.
- **영향:** 인쇄 전 교정지(프루프) 출력 불가. 조판 시스템에서 교정출력은 실무 필수 기능.
- **구현 범위:**
  - [ ] 교정출력 API 엔드포인트 설계 (`POST /editor/page-layout/:uid/proof` 또는 기존 press 흐름 재활용)
  - [ ] `noop` → 실제 교정 PDF 생성 호출 (현재 press PDF 생성 로직 재활용 가능, 화질/해상도 다운샘플링 옵션)
  - [ ] 생성된 교정 PDF를 브라우저에서 미리보기 또는 다운로드
  - [ ] ad-editor.tsx 에도 동일 기능 적용 여부 검토 (광고교정)
  - [ ] 교정출력 이력 추적 (PrintControl status 또는 별도 proof 이력)
- **관련 파일:** `apps/cts/layout/src/routes/editor.tsx`, `apps/cts/layout/src/routes/ad-editor.tsx`, `apps/cts/api/src/modules/editor/`, `apps/cts/api/src/modules/ad-editor/`
- **검증:** 교정출력 버튼 클릭 → PDF 생성 → 브라우저 미리보기/다운로드 동작 확인

#### TODO-P0-3: 집배신 자재 수신 API 규격 정의

- **현상:** 현재 `apps/cts/api/modules/desk/*` (article/image/ad CRUD + lock/unlock + multipart 업로드)는 데모용 성격. 집배신이 호출할 정식 자재 전달 인터페이스 규격이 정의되어 있지 않음.
- **영향:** 집배신(별도 프로젝트)과의 자재 전달 API가 정의되지 않으면 연동 불가. 현재 desk 모듈은 임시 구현으로 집배신 도입 시 중복·충돌 위험.
- **구현 범위:**
  - [ ] 집배신 → publix 자재 전달 API 규격 설계 (기사/이미지/광고 각각)
    - 기사: 본문 + 메타데이터(title, byline, charCount, deptUid, editionUid, sectionUid, regionUid, page) + 갱신/대체 처리 규칙
    - 이미지: 파일 + 메타데이터(width, height, resolution, colorType, imageType) + storage provider 연동
    - 광고: 파일 + 메타데이터(adRegionUid, sectionUid, page, baseCode) + storage provider 연동
  - [ ] 인증 방식: 서비스 토큰(집배신 전용) 또는 기존 JWT 확장
  - [ ] 중복 자재/갱신 처리 규칙 정의 (동일 uid 갱신 시 조판 반영 흐름)
  - [ ] 자재 수신 시 PageLayout/PageLayoutAd 의존성 검증 (수신한 자재가 어떤 지면에 배치되는지 매핑)
  - [ ] 기존 `/desk/*` 엔드포인트를 새 규격으로 마이그레이션 또는 폐기 계획 수립
  - [ ] OpenAPI/스키마 문서화
- **관련 파일:** `apps/cts/api/src/modules/desk/`, `packages/cts/dto/src/article/`, `packages/cts/dto/src/image/`, `packages/cts/dto/src/ad/`
- **검증:** 집배신 시뮬레이터에서 자재 전달 → publix DB에 저장 → 조판 에디터에서 확인

#### TODO-P0-4: PrinterInfo 모델 flesh-out + API + UI

- **현상:** `packages/cts/db/prisma/schema.prisma:284` `model PrinterInfo` 가 `uid`, `mediaInfoUid` 만 있는 stub. API 모듈 없음, UI 없음.
  ```prisma
  model PrinterInfo {
    uid          String     @id @default(uuid())
    mediaInfo    MediaInfo? @relation(fields: [mediaInfoUid], references: [uid])
    mediaInfoUid String?
    @@map("printer_info")
  }
  ```
- **영향:** 인쇄기/출력장치 설정(프린터명, IP, 포트, 출력 디렉토리, FTP 정보, 해상도, 용지 크기 등) 관리 불가. pdf-gen 출력 대상 설정의 근간이 되는 모델.
- **구현 범위:**
  - [ ] `PrinterInfo` 스키마 확장: name, host, port, protocol(LOCAL/FTP/SFTP), credentials(Json 또는 별도 테이블), paperSize, defaultDpi, defaultLpi, isUse, sort, createdAt, updatedAt
  - [ ] OutputInfo 와의 관계 재정의 (OutputInfo.outputTarget이 PrinterInfo를 참조하도록, 또는 OutputInfo를 PrinterInfo 하위로 통합 검토)
  - [ ] API 모듈 생성: `apps/cts/api/src/modules/admin/printer/` (CRUD + 회사 스코프)
  - [ ] DTO 추가: `packages/cts/dto/src/printer/printer.schema.ts`, `printer.response.ts`
  - [ ] UI 추가: `apps/cts/layout/src/routes/admin/printer/index.tsx` (신문사 관리자) + system-ui 에는 ASP 관리자용 PrinterInfo CRUD (선택)
  - [ ] pdf-gen 에서 PrinterInfo를 참조하여 전송 대상 결정하도록 수정 (P0-1 FTP 구현과 연동)
  - [ ] Prisma 마이그레이션
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/cts/api/src/modules/admin/`, `apps/cts/layout/src/routes/admin/`, `packages/cts/dto/src/`
- **검증:** PrinterInfo 등록 → OutputInfo와 연결 → pdf-gen 전송 시 PrinterInfo 설정 사용 확인

---

### 2.2 P1-조판 — 조판 워크플로우 고도화

#### TODO-P1-조판-1: 조판 마감 관리 (Deadline)

- **현상:** `Publish` 모델에 마감시간 필드 없음. `MediaInfo.serverJobTime`(서버작업시간)·`MediaInfo.publishDays` 만 있고, 일별 마감 스케줄 추적 불가. UI에 마감 표시·경고·자동잠금 없음.
- **영향:** 조판 단계 마감 추적·경고·자동잠금 불가. 마감 시간 도과 후에도 조판 변경이 발생하여 인쇄 품질·일정 차질 위험.
- **구현 범위:**
  - [ ] 스키마 확장 검토:
    - `Publish` 에 `layoutDeadline`, `pressDeadline` (DateTime) 추가 — 일별 마감
    - 또는 별도 `DeadlineInfo` 모델 (매체/요일/판별 마감시간 템플릿) + `Publish`에서 인스턴스 참조
  - [ ] API: Publish/deadline 조회·수정 엔드포인트
  - [ ] UI: print-control/monitor 에 마감 시간 표시 + 임박/초과 시 강조 표시
  - [ ] UI: editor/ad-editor 에 마감 시간 표시 + 마감 도과 시 수정 시도 → 경고
  - [ ] (선택) 마감 도과 자동 잠금: 마감 시간 도과 시 PageLayout.isLock 자동 설정
  - [ ] WeekPlan 에도 요일별 마감시간 템플릿 필드 추가 검토
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/cts/api/src/modules/planner/`, `apps/cts/api/src/modules/print-control/`, `apps/cts/layout/src/routes/print-control/`, `apps/cts/layout/src/routes/editor.tsx`
- **검증:** 마감시간 설정 → 마감 임박 시 경고 표시 → 마감 도과 시 자동잠금(선택) 동작 확인

#### TODO-P1-조판-2: Log 모델 flesh-out + 감사 이력 시스템

- **현상:** `packages/cts/db/prisma/schema.prisma:724` `model Log` 가 `uid` 만 있는 stub.
  ```prisma
  model Log {
    uid String @id @default(uuid())
    @@map("log")
  }
  ```
- **영향:** 감사 이력 전무. ASP 운영자와 신문사 관리자 모두 변경 이력 추적 불가. 강판/잠금해제/출력/삭제 등 중요 작업 추적 불가.
- **구현 범위:**
  - [ ] `Log` 스키마 확장: userUid, companyUid, mediaUid, action(생성/수정/삭제/강판/잠금해제/출력/로그인/로그아웃 등), entity(모델명), entityUid, before(Json), after(Json), ip, userAgent, createdAt
  - [ ] 감사 로그 미들웨어 또는 서비스 계층 인터셉터 (Prisma extends 또는 별도 logger service)
  - [ ] API: 로그 조회(필터: 사용자/액션/엔티티/기간) 엔드포인트 (admin/system 용도 분리)
  - [ ] system-ui: 시스템 감사 로그 페이지 (ASP 전체) — `apps/cts/system/src/routes/log/index.tsx` (사이드바 "로그" 버튼이 이미 stub으로 존재)
  - [ ] layout-ui: 신문사 단위 감사 로그 페이지 (선택, admin 권한)
  - [ ] 로그 보존 기간 정책 (예: 90일/1년/무제한) 설정
  - [ ] Prisma 마이그레이션
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/cts/api/src/middlewares/` 또는 별도 audit 모듈, `apps/cts/system/src/routes/`, `apps/cts/layout/src/routes/admin/`
- **검증:** 주요 작업(강판/삭제/출력) 수행 → 로그 DB 저장 → 시스템 로그 페이지에서 조회 확인

#### TODO-P1-조판-3: 출력 재시도 + 진행률 모니터링

- **현상:** `PrintControl.status` enum(`INIT`→`PRESS_PDF_GEN`→`PDF`→`PDF_GEN`→`TIFF`→`TIFF_GEN`→`COMPLETE`/`ERROR`)은 있으나, ERROR 상태에서 자동/수동 재시도 불가, 진행률/ETA 없음. pdf-gen 폴링 루프는 30초 sleep 후 재시도만 하고 실패한 작업은 수동 복구만.
- **영향:** 출력 실패 시 운영자가 직접 PrintControl 상태를 초기화해야 재시도 가능. 대용량 작업 진행 상황 파악 불가.
- **구현 범위:**
  - [ ] API: `POST /print-control/sender/:uid/retry` (ERROR → INIT 초기화, version 체크)
  - [ ] API: `POST /print-control/sender/:uid/cancel` (작업 취소, 상태 전환)
  - [ ] API: `GET /print-control/sender/:uid/status` 상세 (진행 단계, 시작시간, 소요시간)
  - [ ] `PrintControl` 에 `progress` (Int, 0-100), `startedAt`, `completedAt`, `errorMessage` 필드 추가 검토
  - [ ] pdf-gen: 처리 중 진행률 업데이트 (PDF 생성 50%, TIFF 변환 80% 등)
  - [ ] pdf-gen: ERROR 시 재시도 횟수 제한 + exponential backoff (선택)
  - [ ] UI: print-control/sender 에 재시도/취소 버튼 추가, 진행률 표시
  - [ ] UI: print-control/monitor 에 진행률/ETA 표시
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/cts/api/src/modules/print-control/`, `apps/pdf-gen/src/`, `apps/cts/layout/src/routes/print-control/`
- **검증:** 출력 실패 → ERROR 상태 → 재시도 버튼 → INIT 전환 → 재처리 → COMPLETE 확인

#### TODO-P1-조판-4: Preflight 검증

- **현상:** pdf-gen 에서 PDF/TIFF 생성 전 어떠한 사전 검증도 수행하지 않음. 폰트 누락, 이미지 저해상도, 잉크량(TAC) 초과, bleed/trim 오류, ICC 프로파일 누락 등을 사전 검출 불가.
- **영향:** 오류는 인쇄소에서 발견되거나 출력 후에만 확인됨. 재작업 비용 발생.
- **구현 범위:**
  - [ ] Preflight 검증 항목 정의:
    - 폰트 임베딩 누락/글리프 누락 검사
    - 이미지 해상도 검사 (최소 DPI 기준, 예: 250 DPI)
    - 잉크 커버리지(TAC, Total Area Coverage) 검사 (예: 300% 초과 경고)
    - ICC 프로파일 존재/유효성 검사
    - bleed/trim 영역 검증 (페이지 물리 크기 필드 P2-3과 연동)
    - 이미지 클립패스/마스크 무결성
  - [ ] Preflight API: `POST /print-control/sender/:uid/preflight` (검증만 수행, 출력 미수행)
  - [ ] Preflight 결과 모델 (심각도: error/warning/info, 메시지, 위치)
  - [ ] UI: 출력 전 preflight 결과 표시 (오류 시 출력 차단, 경고 시 확인 후 진행)
  - [ ] pdf-gen: 출력 전 preflight 자동 수행 옵션
- **관련 파일:** `apps/pdf-gen/src/`, `apps/cts/api/src/modules/print-control/`, `apps/cts/layout/src/routes/print-control/`, `packages/imaging/src/`
- **검증:** 폰트 누락/저해상도 이미지 케이스에서 preflight 실행 → 오류 검출 확인

#### TODO-P1-조판-5: 조판 버전 이력/Diff/Rollback

- **현상:** `PageLayout.version`, `Article.version` 등은 optimistic lock 용도만. 변경 이력, diff, 과거 버전 회귀 기능 없음.
- **영향:** 조판 변경 이력 추적·비교·과거 회귀 불가. 잘못된 변경 시 원복困难.
- **구현 범위:**
  - [ ] 스키마: `PageLayoutHistory` 모델 (또는 PageLayout에 Json 스냅샷 컬럼 + 버전 번호) — 스냅샷 저장 방식 vs delta 저장 방식 검토
  - [ ] API: 이력 조회, 특정 버전 조회, 두 버전 diff, 특정 버전으로 회귀
  - [ ] Diff 알고리즘: 박스 위치/크기/스타일 변경, 텍스트 변경, 이미지 교체 등 항목별 비교
  - [ ] UI: editor에 버전 타임라인 패널, diff 뷰어 (변경 부분 색상 표시), 회귀 버튼
  - [ ] 자동 스냅샷 저장 시점 정의 (저장 시, 강판 시, 출력 시)
  - [ ] Article/PageLayoutAd 동일 패턴 적용 (선택)
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/cts/api/src/modules/editor/`, `apps/cts/api/src/modules/ad-editor/`, `apps/cts/layout/src/components/editor/`
- **검증:** 조판 변경 저장 → 이력 타임라인 표시 → 두 버전 diff → 이전 버전 회귀 동작 확인

---

### 2.3 P1-ASP — ASP 인프라 관리 고도화 (system-ui)

#### TODO-P1-ASP-1: system-ui 감사 로그 페이지

- **현상:** `apps/cts/system/src/components/layout/app-shell.tsx` 사이드바에 "로그" 버튼이 있으나 라우트 없음 (stub).
- **영향:** ASP 운영자가 플랫폼 전체 감사 이력 확인 불가.
- **구현 범위:**
  - [ ] `apps/cts/system/src/routes/log/index.tsx` 생성
  - [ ] 감사 로그 API 연동 (TODO-P1-조판-2 Log 모델 flesh-out 에서 시스템 스코프 조회 엔드포인트)
  - [ ] 필터: 업체/사용자/액션/기간/엔티티
  - [ ] 상세 보기: before/after Json diff 표시
- **의존성:** TODO-P1-조판-2 (Log 모델) 선행 필요
- **관련 파일:** `apps/cts/system/src/routes/log/index.tsx`, `apps/cts/system/src/components/layout/app-shell.tsx`
- **검증:** 로그 페이지 진입 → 필터 → 상세 조회 동작

#### TODO-P1-ASP-2: system-ui 인프라 모니터링 (pdf-gen 작업 현황)

- **현상:** `apps/cts/layout` 의 `/print-control/monitor` 는 신문사 스코프. ASP 운영자가 전 업체·전 매체의 pdf-gen 작업 현황·실패 현황을 볼 UI 없음.
- **영향:** ASP 운영자가 pdf-gen 백엔드 작업 상태·실패 추적 불가. 장애 감지 지연.
- **구현 범위:**
  - [ ] `apps/cts/system/src/routes/monitor/index.tsx` 생성
  - [ ] API: 시스템 스코프 PrintControl 조회 (전 업체/매체, status별 집계)
  - [ ] 대시보드: 상태별 작업 수, 실패 작업 목록, 평균 처리 시간
  - [ ] 실패 작업 클릭 → 상세 (에러 메시지, 재시도 버튼 — TODO-P1-조판-3와 연동)
  - [ ] 자동 새로고침
- **관련 파일:** `apps/cts/system/src/routes/monitor/index.tsx`, `apps/cts/api/src/modules/print-control/` (시스템 스코프 조회 추가)
- **검증:** 모니터링 페이지에서 전 업체 작업 현황 표시, 실패 작업 상세 확인

#### TODO-P1-ASP-3: system-ui 대시보드

- **현상:** `apps/cts/system/src/routes/index.tsx` 가 "Publix System" 텍스트만 표시하는 placeholder.
- **영향:** ASP 운영자가 플랫폼 전현황(업체 수, 사용자 수, 매체 수, 당일 출력 작업 수, 실패 현황 등)을 한눈에 파악 불가.
- **구현 범위:**
  - [ ] 대시보드 카드: 업체 수, 활성 사용자 수, 매체 수, 당일 출력 작업 수/성공률/실패 수
  - [ ] 최근 활동 목록 (최근 로그인, 최근 출력, 최근 실패)
  - [ ] 업체별 출력량 순위 (선택)
  - [ ] 알림 배너: 실패 작업 임계치 초과 시 (선택)
- **의존성:** TODO-P1-ASP-2 (모니터링)와 연동
- **관련 파일:** `apps/cts/system/src/routes/index.tsx`, 신규 컴포넌트 `apps/cts/system/src/components/dashboard/`
- **검증:** 대시보드 진입 → 주요 지표 표시 확인

#### TODO-P1-ASP-4: system-ui 백업/복구 관리

- **현상:** 백업 관련 모델·API·UI 전무.
- **영향:** ASP 플랫폼 데이터 백업/복구 관리 불가. 장애 시 데이터 손실 위험.
- **구현 범위:**
  - [ ] 백업 전략 수립: DB 백업(PgDump/스냅샷), 스토리지 백업(파일 시스템/S3 버저닝)
  - [ ] 백업 이력 모델 (`BackupInfo`: type, startedAt, completedAt, size, status, location)
  - [ ] 백업 스케줄러 (cron 기반, 매일/주별)
  - [ ] API: 백업 실행/조회/복구 엔드포인트
  - [ ] UI: 백업 이력 페이지, 수동 백업 버튼, 복구 마법사
  - [ ] 백업 파일 보관 정책 (개수/기간)
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/cts/api/src/modules/system/` (백업 서브모듈), `apps/cts/system/src/routes/backup/`
- **검증:** 수동 백업 실행 → 백업 파일 생성 → 이력 표시 → 복구 테스트

#### TODO-P1-ASP-5: system-ui 과금/구독 한도 관리

- **현상:** `CompanyRole` 모델에 `mediaLimit`, `userLimit`, `pageLimit` 필드는 있으나 관리 UI 없음. 사용량 추적 불가.
- **영향:** ASP 업체별 한도 관리·과금 데이터 산출 불가.
- **구현 범위:**
  - [ ] `CompanyRole` 한도 관리 UI (현재 업체 상세 페이지 또는 별도 라우트)
  - [ ] 사용량 집계: 업체별 활성 매체 수, 활성 사용자 수, 당월 출력 페이지 수
  - [ ] 한도 초과 시 신규 생성 차단 + 경고
  - [ ] (선택) 과금 데이터 내보내기 (월별 사용량 리포트)
- **관련 파일:** `apps/cts/system/src/components/company/`, `apps/cts/api/src/modules/system/`
- **검증:** 한도 설정 → 초과 시 생성 차단 동작 확인

---

### 2.4 P2 — 고도화 (Enhancement)

#### TODO-P2-1: 매체별 출력 파라미터 설정

- **현장:** `apps/pdf-gen` 의 DPI(1200), LPI(100), 스크린각(C15°/M75°/Y0°/K45°), ICC 프로파일 경로, Ghostscript 플래그 모두 하드코딩. 매체별 인쇄 조건 반영 불가.
- **구현 범위:**
  - [ ] 스키마: `MediaInfo` 또는 `PrinterInfo`(P0-4)에 출력 파라미터 필드/Json 추가 (dpi, lpi, screeningAngles, iccProfilePath, gsFlags)
  - [ ] pdf-gen: 하드코딩 상수 → DB 조회 값 사용
  - [ ] UI: 매체/프린터 관리 페이지에서 파라미터 편집
  - [ ] 기본값 폴백 (설정 없을 때 현재 하드코딩값 사용)
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/pdf-gen/src/tiff/tiff.ts`, `apps/pdf-gen/src/pdf/pdf.ts`, `apps/cts/layout/src/routes/admin/media/`
- **검증:** 매체 A는 1200DPI, 매체 B는 2400DPI 설정 → 각각 다른 DPI로 TIFF 생성 확인

#### TODO-P2-2: PDF/X, Spot color, Trapping 지원

- **현상:** 미구현.
- **영향:** 고급 인쇄소 요구 포맷/기능 대응 불가. (한국 신문 환경에서는 필수성 낮음, 인쇄소 요구 시 적용)
- **구현 범위:**
  - [ ] PDF/X-1a 또는 PDF/X-4 출력 옵션 (Ghostscript pdfwrite 설정 변경)
  - [ ] Spot color plate 처리 (tiff 분판 시 별색 plate 추가)
  - [ ] Trapping 자동/수동 적용 (pdf-lib 또는 별도 라이브러리 검토)
  - [ ] ICC 프로파일 다중 지원 (매체별 — TODO-P2-1과 연동)
- **관련 파일:** `apps/pdf-gen/src/`, `packages/imaging/src/`
- **검증:** PDF/X 출력 옵션 적용 → PDF/X 규격 준수 확인, 별색 plate 생성 확인

#### TODO-P2-3: 실시간 알림

- **현상:** 없음.
- **영향:** 강판/잠금해제/출력완료/마감경고 등을 사용자가 실시간으로 받을 수 없음.
- **구현 범위:**
  - [ ] 알림 채널 결정: WebSocket(SSE) 또는 polling
  - [ ] 알림 이벤트 정의: 강판/해제, 출력 완료/실패, 마감 임박, 자재 수신(P0-3와 연동)
  - [ ] 알림 모델 (`NotificationInfo`: userUid, type, message, read, createdAt)
  - [ ] API: 알림 조회/읽음 처리
  - [ ] UI: 헤더 알림 벨 + 드롭다운 + 안읽음 카운트
- **관련 파일:** `apps/cts/api/src/middlewares/` 또는 별도 notification 모듈, `apps/cts/layout/src/components/layout/`, `apps/cts/system/src/components/layout/`
- **검증:** 강판 발생 → 해당 사용자 알림 표시 확인

#### TODO-P2-4: 매체별 RBAC 적용

- **현상:** `UserRole.mediaUid` 필드는 존재하나 role-check 미들웨어(`requireAdmin`/`requirePlanner`/`requireEditor`/`requireAdEditor`/`requirePrintControl`)가 mediaUid를 사용하지 않음. 같은 업체 내 매체별 권한 분리 불가.
- **영향:** 한 업체가 다수 매체를 운영할 때 매체별 독립 권한 관리 불가.
- **구현 범위:**
  - [ ] role-check 미들웨어에 mediaUid 검증 추가 (현재 companyUid만 검증)
  - [ ] API: 사용자 역할을 매체 스코프로 조회/수정
  - [ ] UI: 사용자 관리에서 매체별 역할 할당
  - [ ] workspace context에서 현재 매체 역할 반영
- **관련 파일:** `apps/cts/api/src/middlewares/`, `apps/cts/api/src/modules/admin/user/`, `apps/cts/layout/src/contexts/workspace-context.tsx`, `apps/cts/layout/src/stores/auth-store.tsx`
- **검증:** 사용자가 매체A는 editor, 매체B는 planner → 각 매체 진입 시 권한 반영 확인

#### TODO-P2-5: 폰트 weight/style DB 컬럼 추가

- **현상:** `apps/pdf-gen/src/lib/load-fonts.ts` 에서 폰트 weight를 400, style을 'normal'로 하드코딩. `FontInfo` 스키마에 weight/style 컬럼 없음.
- **영향:** 볼드/이탤릭 등 폰트 변형 사용 불가. 신문 타이포그래피 다양성 제한.
- **구현 범위:**
  - [ ] `FontInfo` 스키마에 `weight` (Int, 기본 400), `style` (String, 기본 'normal') 추가
  - [ ] UI: 폰트 등록 시 weight/style 입력
  - [ ] pdf-gen: DB 값 사용
  - [ ] layout-element: 폰트 로드 시 weight/style 반영
  - [ ] Prisma 마이그레이션
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/pdf-gen/src/lib/load-fonts.ts`, `apps/cts/layout/src/routes/admin/font-info/`, `packages/layout-element/`
- **검증:** 볼드 폰트 등록 → PDF 생성 시 볼드 적용 확인

#### TODO-P2-6: 페이지 물리 크기 필드 추가

- **현상:** `PageInfo` 모델에 width/height/bleed 없음. `MediaInfo`에도 없음. `PageStructInfo.data` (Json)에 불완전하게 포함될 수 있으나 구조화되지 않음.
- **영향:** 지면 물리 크기·여백(bleed) 정의 부재. pdf-gen 출력 페이지 크기 기준 불명확. Preflight(TODO-P1-조판-4)의 trim/bleed 검증 불가.
- **구현 범위:**
  - [ ] 스키마: `PageInfo` 또는 `MediaInfo`에 `pageWidth`, `pageHeight`, `bleed` (단위 mm) 추가 검토
  - [ ] 또는 `PageStructInfo.data` Json 스키마 표준화 (width/height/bleed 포함)
  - [ ] pdf-gen: 페이지 크기 설정 시 DB 값 사용
  - [ ] UI: 지면구조/매체 관리에서 페이지 크기 편집
  - [ ] Prisma 마이그레이션
- **관련 파일:** `packages/cts/db/prisma/schema.prisma`, `apps/pdf-gen/src/`, `apps/cts/layout/src/routes/admin/page-struct/` 또는 `admin/media/`
- **검증:** 페이지 크기 설정 → PDF 생성 시 크기 반영 확인

#### TODO-P2-7: `/monitor` 라우트 정리 (layout-ui)

- **현상:** `apps/cts/layout/src/routes/monitor/index.tsx` 가 placeholder `<div>모니터링 페이지</div>`. 실제 모니터링은 `/print-control/monitor`에서 처리.
- **영향:** 라우트 중복/혼란. 사용자 진입 시 의미 없는 페이지.
- **구현 범위:**
  - [ ] `/monitor` 라우트 제거
  - [ ] 또는 `/print-control/monitor`로 리다이렉트
  - [ ] 사이드바/네비게이션에서 `/monitor` 링크 제거
- **관련 파일:** `apps/cts/layout/src/routes/monitor/index.tsx`, 네비게이션 컴포넌트
- **검증:** `/monitor` 접근 시 리다이렉트 또는 404 확인

---

## 3. 집배신 연동 인터페이스 점검 (별도 추진 권장)

> 집배신 프로젝트 도입 시점에 맞춰 별도 진행. publix 측 준비 항목.

### 3.1 집배신 자재 수신 인터페이스 (TODO-P0-3 상세)

| 점검 항목                    | 현상                                                                                                           | 평가/조치                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 자재 메타데이터 모델          | Article/Image/Ad 모델에 조판 필요 최소 메타데이터는 갖춰짐                                                       | 양호 — 집배신 전달 시 활용 가능                                                                                             |
| 자재-페이지 배치 매핑         | Article/Image/Ad에 `page` 정수 필드만, 별도 배치 모델 없음. PageLayout이 배치 정보를 들고 있는 구조 확인 필요        | ⚠️ 집배신이 자재 + 페이지 배치 정보를 전달할 때 PageLayout/PageLayoutAd와 매핑하는 흐름 정의 필요                              |
| 중복 자재/갱신 처리           | `version` 필드는 optimistic lock 용도. 집배신 갱신 시 조판 반영 흐름 정의 안 됨                                  | ⚠️ 동일 uid 갱신 시 조판에 반영되는 흐름(자동 업데이트 vs 수동 갱신) 정의 필요                                                |
| 데모용 desk 모듈 향후 처리    | `apps/cts/api/modules/desk/*`와 `apps/cts/layout/routes/desk/*`가 그대로 남음                                          | 집배신 도입 시 제거 또는 자재함 기능으로 역할 재정의 필요. 마이그레이션 계획 수립                                            |
| 집배신 수신 API 규격 문서화   | 미정                                                                                                            | ❌ OpenAPI/스키마 문서 작성 필요 (TODO-P0-3)                                                                                |

### 3.2 집배신 영역 제외 항목 (publix 점검 대상 아님)

- 기사 집배 워크플로우(상태머신: draft→검토→승인→게재)
- 다단계 편집 승인 체인(데스크→편집국장→편집인)
- 기사 검색/인덱싱
- 편집 마감(집배신 단계 마감)
- 기사 버전 이력(집배신 단계)

> 위 항목들은 집배신 프로젝트에서 구현되어야 하며, publix은 자재 수신 후 조판 단계부터 담당.

---

## 4. 우선순위 매트릭스

| 우선순위    | 과제 ID            | 과제명                          | 예상 난이도 | 비고                              |
| ----------- | ------------------ | ------------------------------- | ----------- | --------------------------------- |
| **P0**      | TODO-P0-1          | FTP 전송 구현 (pdf-gen)         | 중          | 프로덕션 차단 — 인쇄소 연계 필수  |
| **P0**      | TODO-P0-2          | 교정출력 버튼 실구현            | 중          | 프로덕션 차단 — 실무 필수         |
| **P0**      | TODO-P0-3          | 집배신 자재 수신 API 규격 정의  | 상          | 집배신 도입 시점 선행 필요        |
| **P0**      | TODO-P0-4          | PrinterInfo 모델 flesh-out + API + UI | 중상    | 출력 장치 관리 기반               |
| **P1-조판** | TODO-P1-조판-1     | 조판 마감 관리                  | 중          |                                    |
| **P1-조판** | TODO-P1-조판-2     | Log 모델 flesh-out + 감사 이력  | 상          | ASP/조판 공통 기반                |
| **P1-조판** | TODO-P1-조판-3     | 출력 재시도 + 진행률 모니터링   | 중          |                                    |
| **P1-조판** | TODO-P1-조판-4     | Preflight 검증                  | 상          |                                    |
| **P1-조판** | TODO-P1-조판-5     | 조판 버전 이력/Diff/Rollback    | 상          |                                    |
| **P1-ASP**  | TODO-P1-ASP-1      | system-ui 감사 로그 페이지      | 중          | P1-조판-2 선행                    |
| **P1-ASP**  | TODO-P1-ASP-2      | system-ui 인프라 모니터링       | 중          |                                    |
| **P1-ASP**  | TODO-P1-ASP-3      | system-ui 대시보드              | 중          |                                    |
| **P1-ASP**  | TODO-P1-ASP-4      | system-ui 백업/복구 관리        | 상          |                                    |
| **P1-ASP**  | TODO-P1-ASP-5      | system-ui 과금/구독 한도 관리    | 중          |                                    |
| **P2**      | TODO-P2-1          | 매체별 출력 파라미터 설정       | 중          |                                    |
| **P2**      | TODO-P2-2          | PDF/X, Spot color, Trapping    | 상          | 한국 신문 환경에서 필수성 낮음    |
| **P2**      | TODO-P2-3          | 실시간 알림                     | 중상        |                                    |
| **P2**      | TODO-P2-4          | 매체별 RBAC 적용                | 중          |                                    |
| **P2**      | TODO-P2-5          | 폰트 weight/style DB 컬럼       | 하          |                                    |
| **P2**      | TODO-P2-6          | 페이지 물리 크기 필드           | 중          | Preflight와 연동                  |
| **P2**      | TODO-P2-7          | `/monitor` 라우트 정리           | 하          |                                    |

---

## 5. 제외 항목 (한국 인쇄 환경·설계 특성상 불필요)

| 항목                  | 제외 사유                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 합판 (Imposition)       | 한국 윤전기+옵셋+CTP 환경에서 1페이지 = 1인쇄판. 합판 단계 자체가 존재하지 않음. 현재 pdf-gen의 1 PrintControl = 1페이지 설계는 인쇄 환경에 정합.            |
| Image/Ad.filePath 필드 | `packages/cts/storage` provider 패턴으로 UID 기반 파일 접근. 추후 클라우드 provider 추가 시에도 DB 스키마 변경 없이 provider 교체만으로 대응. 필드 불필요.        |
| 집배신 워크플로우       | 기사/이미지/광고 집배·상태관리·승인체인·검색·마감·버전이력 = 별도 집배신 프로젝트 영역. publix은 자재 수신 후 조판 단계부터 담당.                            |

---

## 6. 총평

조판 시스템의 코어 파이프라인(지면계획 → 조판/판짜기 → 광고편집 → PDF/TIFF 생성)은 거의 완벽하게 구현되어 있으며, 1페이지 = 1인쇄판 구조도 한국 윤전기+옵셋+CTP 환경에 정합합니다. `packages/cts/storage` 의 provider 패턴으로 스토리지 추상화까지 잘 갖춰져 있어 클라우드 확장도 용이합니다.

**프로덕션 투입 차단 요인(P0) 4건:**
1. FTP 전송 누락 (현재 LOCAL만 동작)
2. 교정출력 버튼 noop (인쇄 전 교정지 출력 불가)
3. 집배신 자재 수신 API 규격 미정의 (집배신 연동 필수)
4. PrinterInfo stub (출력 장치 관리 기반 부재)

위 4건 보완 시 프로덕션 투입 가능 수준. 그 외는 조판 워크플로우 고도화(마감·이력·preflight)와 ASP 운영 도구 보강으로 단계적으로 다듬어지는 수준입니다.

합판·Image/Ad.filePath 필드·집배신 내부 워크플로우는 각각 한국 인쇄 환경·스토리지 설계·역할 분담 특성상 제외합니다.