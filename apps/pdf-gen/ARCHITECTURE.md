# pdf-gen — ARCHITECTURE.md

> Describes the structural and technical foundations of this project.
> Read this before starting any implementation work.

## PURPOSE

공정모니터링에서 전송한 데이터를 실제 PDF, TIFF 등으로 렌더링하여 지정된 타겟(`LOCAL`, `FTP`)으로 전송하는 CLI 도구.

- **입력**: 공정모니터링 시스템이 전송한 렌더링 작업 데이터 (DB `PrintControl` 행)
- **출력**: Press PDF / Screen PDF / TIFF 분판 등의 파일
- **전송 타겟**:
  - `LOCAL` — 로컬 파일시스템 경로
  - `FTP` — 원격 FTP 서버 (현재 미구현, 로그만 남김)

세 가지 독립 브랜치가 polling 루프로 동작한다:

| 브랜치 | 진입점 | 입력 상태 | 출력 |
|--------|--------|-----------|------|
| `press` | `runPress()` | `INIT` | 인쇄용 CMYK PDF → `press-pdf/` 스토리지 |
| `pdf` | `runPdf()` | `PDF` | 스크린/배포용 PDF (Ghostscript 변환) → `output/` |
| `tiff` | `runTiff()` | `TIFF` | 1-bit halftoned TIFF C/M/Y/K 분판 → `output/` |

## STACK

| Layer | Choice |
|-------|--------|
| Language | TypeScript 7 (`strict`) |
| Entry point | `src/app.ts` — 직접 인자 파싱 (CLI 프레임워크 없음) |
| Runtime executor | vite-node |
| Bundler | Vite 8 |
| Test framework | Vitest 3 |
| Linter | ESLint 제외 (TypeScript 7 미지원) — `tsc --noEmit`으로 타입 검증 |
| Module system | ESM (`"type": "module"`) |
| Logger | `@paper-gen/core` (shared) |
| PDF library | pdf-lib + @pdf-lib/fontkit |
| Imaging | `@paper-gen/imaging` (clip path, mask, color conversion) |
| Layout engine | `layout-element` (DocumentEngine, Node.js에서 직접 구동) — `extractPostData()`에서 printPostData 추출 |
| External tools | Ghostscript (`gs`), ImageMagick (`magick`), Inkscape, Potrace |
| Database | `@paper-gen/db` (Prisma) |

## PROJECT STRUCTURE

```
pdf-gen/
├── src/
│   ├── app.ts                  # Entry point — 인자 파싱 + 브랜치 분기
│   ├── app.test.ts             # Smoke test
│   ├── document-pdf/           # 공통 모듈 — 지면 JSON → PDF 생성 파이프라인
│   │   ├── index.ts            # barrel export
│   │   ├── generate-document-pdf.ts # generateDocumentPdf() — 파이프라인 단일 진입점
│   │   ├── extract-post-data.ts # DocumentEngine(layout-element)으로 printPostData 추출 (Node.js)
│   │   ├── render-pdf.ts       # pdf-lib로 PDF 생성 (text/image/border)
│   │   ├── load-fonts.ts       # DB에서 폰트 로드 + base64 변환
│   │   ├── load-colors.ts      # DB에서 CMYK 색상 로드
│   │   ├── inline-images.ts    # DocumentData 순회 → 이미지 URL 인라인 + 실제 경로 수집
│   │   └── types.ts            # FontEntry 등 공통 타입
│   ├── press/                  # Press PDF 브랜치 (document-pdf 소비)
│   │   ├── index.ts            # barrel export
│   │   └── press.ts            # runPress() — polling 루프 + 저장/상태 전이
│   ├── pdf/                    # Screen PDF 브랜치
│   │   ├── index.ts            # barrel export
│   │   └── pdf.ts              # runPdf() — Ghostscript로 PC PDF 변환
│   ├── tiff/                   # TIFF 분판 브랜치
│   │   ├── index.ts            # barrel export
│   │   └── tiff.ts             # runTiff() — tiffsep → halftone 파이프라인
│   ├── proof/                  # 교정출력 브랜치 (document-pdf 소비)
│   │   ├── index.ts            # barrel export
│   │   ├── proof.ts            # runProof() — polling 루프 + 스냅샷 읽기 + 상태 전이 + 프린터 전송
│   │   └── print-proof.ts      # CUPS 임시 큐 등록/인쇄 (lpadmin/lp/lpstat)
│   └── lib/                    # 공통 라이브러리
│       ├── index.ts            # barrel export
│       ├── print-control.ts    # PrintControl DB 조회 + 파일 읽기
│       ├── output-target.ts    # OutputTarget 파싱, 파일명 템플릿, 상태 업데이트
│       ├── storage.ts          # LocalStorageProvider 인스턴스
│       ├── overlay-image.ts    # PDF에 이미지 snippet 합성
│       ├── image-to-pdf-snippet.ts # 이미지 → PDF snippet (clip path + crop)
│       ├── sleep.ts            # Promise-based sleep
│       └── utils.ts            # isFileValid, quietUnlink
├── icc/
│   └── WAN-IFRAnewspaper26v5.icc  # 신문 인쇄용 ICC 프로파일
├── docs/
│   ├── press-pdf-generation.md # Press PDF 생성 상세 가이드
│   └── tiff-color-separation.md # TIFF 분판 상세 가이드
├── AGENTS.md
├── ARCHITECTURE.md
├── RULES.md
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## EXECUTION MODEL {#execution-model}

| Mode | Command | Notes |
|------|---------|-------|
| Development | `vite-node src/app.ts` | Runs TypeScript directly, no compile step |
| Production build | `vite build` | Outputs to `dist/`; entry registered in `package.json#bin` |
| Type check | `tsc --noEmit` | Type check only — never used as build tool |
| Press branch | `vite-node src/app.ts press` | Polling loop: `fetchPrintControl('INIT')` → generate press PDF |
| PDF branch | `vite-node src/app.ts pdf` | Polling loop: `fetchPrintControl('PDF')` → Ghostscript PC PDF 변환 |
| TIFF branch | `vite-node src/app.ts tiff` | Polling loop: `fetchPrintControl('TIFF')` → 분판 TIFF 생성 |
| Proof branch | `vite-node src/app.ts proof` | Polling loop: `ProofPrintControl(INIT)` → 교정 PDF 생성 → 프린터 전송 |

### Prohibited tools
`ts-node`, `tsx`, `esbuild` (direct), `webpack` — do not introduce these.

## DATA FLOW

### Press 브랜치

```
PrintControl (status=INIT)
  → fetchPrintControl('INIT')
  → updateStatus(PRESS_PDF_GEN)
  → readPrintControlFile()       # layout JSON 읽기
  → generateDocumentPdf()        # document-pdf 공통 모듈 (아래 참조)
  → storage.writeRaw()           # press-pdf 저장
  → output 복사 (enablePressPdf)
  → updateStatus(PDF|TIFF|COMPLETE)
```

`generateDocumentPdf()`(`src/document-pdf/`)는 지면 JSON(DocumentData) → PDF 생성 파이프라인의
단일 진입점으로, press 브랜치와 교정출력(proof print) 등 모든 문서→PDF 소비자가 공유한다.

```
generateDocumentPdf({ companyUid, documentData })
  → loadFonts() + loadColors()   # DB에서 리소스 로드 (사전 주입 가능)
  → inlineImages()               # 이미지 URL → base64 + 실제 경로 수집
  → extractPostData()            # DocumentEngine(Node.js) → printPostData (mm)
  → renderPdf()                  # pdf-lib로 CMYK PDF 생성
  → { pdfBuffer, realImages }    # 저장 위치는 호출자가 결정
```

### PDF 브랜치

```
PrintControl (status=PDF)
  → fetchPrintControl('PDF')
  → updateStatus(PDF_GEN)
  → Ghostscript (gs)로 press-pdf → screen PDF 변환
  → output 복사 (enablePdf)
  → updateStatus(TIFF|COMPLETE)
```

### TIFF 브랜치

```
PrintControl (status=TIFF)
  → fetchPrintControl('TIFF')
  → updateStatus(TIFF_GEN)
  → Ghostscript tiffsep로 CMYK 분판 (Step 1)
  → ImageMagick으로 RAW 추출 (Step 2)
  → Ghostscript tiffg4로 halftone (Step 3, 병렬)
  → output 복사 (enableTiff)
  → updateStatus(COMPLETE, psAt)
```

### Proof 브랜치 (교정출력)

```
ProofPrintControl (status=INIT)
  → fetchProofPrintControl()     # 가장 오래된 INIT 행 + PrinterInfo join
  → updateStatus(PRESS_PDF_GEN)
  → readProofSnapshot()          # proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json 읽기
  → generateDocumentPdf()        # document-pdf 공통 모듈로 교정 PDF 생성
  → updateStatus(PRINTING)
  → printProof()                 # CUPS 임시 큐 등록 → lp 제출 → 스풀 완료 폴링 → 최종 상태 검증 → 큐 삭제
  → updateStatus(SUCCESS|ERROR)
```

`printProof()`(`src/proof/print-proof.ts`)는 매 출력마다 `lpadmin -p tmp_{uuid} -v {device-uri} -E -m {driver}`로
일회성 CUPS 큐를 등록하고 `lp -o fit-to-page`로 PDF를 제출한 뒤, `lpstat -o` 폴링으로 스풀 이탈을
확인하고 `lpstat -W completed`로 최종 상태(completed/canceled/aborted)까지 검증한 후
`lpadmin -x`로 큐를 정리한다. device URI는 프린터 프로토콜에 따라
`socket://`(JetDirect), `ipp://`, `lpd://`로 구성된다.

## DEPENDENCY POLICY

- New **runtime** dependencies require user approval before install (`pnpm add`)
- `@types/*` dev dependencies may be added autonomously
- Prefer built-in Node.js APIs over external packages where feasible
- Shared logger is provided by `@paper-gen/core` — do not introduce a separate logger package
- `@paper-gen/imaging` provides clip path extraction, mask rendering, color conversion, and image-to-PDF conversion — do not re-implement these
- `layout-element` is the Web Component layout engine — import only its Node.js engine layer (`DocumentEngine` + `FontLoaderEngineImpl`/`ColorRegistryEngineImpl`) in `extractPostData()`. The custom elements / IIFE bundle are browser-only artifacts and must not be imported in Node.js code.

## LINT POLICY

ESLint is intentionally excluded because `typescript-eslint` does not yet support TypeScript 7.
Type safety is enforced via `tsc --noEmit` with `strict: true` in the monorepo's shared tsconfig.
Revisit ESLint integration once `typescript-eslint` ships TS7 support.

## EXTERNAL TOOL DEPENDENCIES

| Tool | Used by | Purpose |
|------|---------|---------|
| Ghostscript (`gs`) | `pdf.ts`, `tiff.ts`, `@paper-gen/imaging` | PDF 변환, tiffsep 분판, halftone |
| ImageMagick (`magick`) | `tiff.ts`, `@paper-gen/imaging` | 이미지 메타 조회, CMYK 변환, 채널 분리 |
| Inkscape | `@paper-gen/imaging` | 벡터 클리핑 경로 추출 폴백 |
| Potrace | `@paper-gen/imaging` | 마스크 채널 → SVG 변환 |
| CUPS (`lpadmin`, `lp`, `lpstat`) | `src/proof/print-proof.ts` | 교정출력 — 1회성 큐 등록/인쇄/스풀링 대기/정리 |

### CUPS 배포 전제조건 {#cups-prerequisites}

proof 브랜치가 실행되는 호스트는 다음 조건을 충족해야 한다. 미충족 시 교정출력이 모두 실패한다:

| 조건 | 이유 |
|------|------|
| CUPS 데몬(`cupsd`) 실행 중 | `lp`/`lpstat`/`lpadmin`이 모두 로컬 cupsd(localhost:631)와 통신 |
| pdf-gen 실행 계정이 CUPS 관리 그룹 멤버 | `lpadmin` 큐 등록/삭제는 `cups-files.conf`의 `SystemGroup`(예: `sys root wheel`, 데비안계는 `lpadmin`) 멤버 권한 필요 |
| cups-filters 설치 (`lpinfo -m` 동작 확인) | PDF → 프린터 형식 변환 필터 체인(`universal`, `gstoraster` 등) 제공. `PrinterDriver` 동기화(`lpinfo -m`)도 동일 의존 |

`PrinterDriver`는 생성 API가 없어 `POST /system/printer-driver/sync`(`lpinfo -m` 기반 upsert)로만 등록되며,
UI에서도 동기화된 목록의 Select 선택만 허용하므로 `lpadmin -m`에 유효하지 않은 driverId가 유입될 경로가 없다.

## ENVIRONMENT VARIABLES

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | Prisma/PostgreSQL 연결 문자열 | — |
| `STORAGE_BASE_DIR` | 스토리지 루트 경로 | `../../../../storage` (상대 경로) |
| `PAPER_GEN_TEMP_DIR` | 임시 작업 디렉터리 | 시스템 임시 디렉터리 |
| `POTRACE_BACKEND` | Potrace 실행 백엔드 (`wasm` 또는 `cli`) | `wasm` |