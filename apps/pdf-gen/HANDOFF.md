# pdf-gen 작업 상태 — 2025-07-31

## 완료된 커밋 (main 브랜치)

| 커밋 | 내용 |
|------|------|
| `43d18ce` | `feat(db): extract packages/db` — Prisma 스키마/클라이언트 추출 |
| `a9b3eee` | `chore(db): stop tracking generated client` |
| `7ca2470` | `feat(storage): extract packages/storage` — storage 패키지 추출 |

## 미커밋 작업 (working tree)

### `apps/pdf-gen/` (전체 미추적) — PDF/TIFF 생성 CLI

```
apps/pdf-gen/src/
├── index.ts                    # 진입점 — merge/pdf/tiff 옵션 파싱, runMerge()
├── lib/
│   ├── merge.ts                 # fetchMergeTarget (DB), readPrintControlFile (storage→JSON→DocumentData)
│   ├── merge.test.ts            # 단위 테스트 (mock prisma)
│   ├── storage.ts               # LocalStorageProvider 싱글톤 (STORAGE_BASE_DIR)
│   ├── load-fonts.ts            # DB FontInfo 조회 → storage 폰트 파일 → base64 FontEntry[]
│   ├── load-colors.ts           # DB ColorInfo 조회 → CMYKColorSet (0-255)
│   ├── inline-images.ts         # IMAGE/{uid}, AD/{uid} URL 파싱 → DB조회 → work 이미지 base64 주입 + realImages 맵
│   ├── draw-border.ts           # PDF 테두리 그리기 (pdf-lib)
│   ├── extract-svg.ts           # EPS/TIFF에서 클리핑 패스/알파 마스크 SVG 추출
│   ├── image-to-masked-png.ts   # 이미지 → 마스크 적용된 PNG
│   ├── image-to-pdf-snippet.ts  # ★ 이미지 → 클리핑된 PDF snippet (문제 파일)
│   ├── overlay-image.ts         # ★ snippet PDF를 메인 PDF에 overlay (문제 파일)
│   ├── path-utils.ts            # SVG path → PDF operator 변환
│   ├── sleep.ts, utils.ts       # 유틸
│   └── index.ts                 # lib barrel
├── process/
│   ├── convert-color.ts         # RGB → CMYK 색상 변환 (pdf-lib)
│   ├── convert-pdf.ts           # Ghostscript PDF 처리
│   ├── post-process.ts          # ★ 이미지 overlay + 테두리 그리기 (문제 파일)
│   ├── preflight.ts             # placeholder
│   └── index.ts                 # process barrel
├── render/
│   └── render-pdf.ts            # ★ Playwright 렌더링 파이프라인 (문제 파일)
└── index.test.ts
```

### `packages/db/prisma/schema.prisma` (수정됨, 미커밋)

- `PrintControl`에 `@@index([status, pressedAt])` 추가
- `PrintStatus` enum에 `CANCEL`, `ERROR` 추가

### 기타 미커밋

- `pnpm-lock.yaml` 변경
- `packages/layout-element` 서브모듈 변경

---

## merge 작업 흐름 (현재 구현)

```
pnpm dev merge
  → fetchMergeTarget()     : DB에서 status=INIT, pressedAt ASC 1건 조회
                             → { uid, version, companyUid, pubDate }
  → readPrintControlFile()  : storage에서 print-control JSON 읽기 → DocumentData
  → loadFonts()             : DB FontInfo → storage 폰트 파일 → base64 FontEntry[]
  → loadColors()            : DB ColorInfo → CMYKColorSet
  → inlineImages()          : DocumentData 트리 순회
                             → IMAGE/{uid}, AD/{uid} 파싱
                             → DB에서 image/ad 레코드 조회 (extension, createdAt, version)
                             → work 이미지({uid}.work.{ver}.png) 읽기 → base64 → image.url을 data URI로 치환
                             → 원본 이미지({uid}.{ver}.{ext}) 경로 → realImages 맵
                             → image.id에 원본 URL 저장
  → renderPdf()             : 4단계 파이프라인
     1. Playwright chromium → layout-element IIFE 주입 → DocumentData 설정 → layout() → render() → page.pdf()
     2. processConvertColor  : RGB → CMYK (pdf-lib, colorDict)
     3. processConvertPDF   : Ghostscript (CMYK 강제, K100 보존)
     4. processPost          : realImages 맵에서 원본 경로 찾기 → overlayImageOnPdf → drawBorder
```

---

## ★ 현재 문제: post-process 이미지 크기가 너무 작음

### 증상

최종 PDF(`step4-final.pdf`)에서 이미지가 원본보다 작게 렌더링됨.
`afc6af16-9e20-4223-8111-24b2eebb0d0e.1.eps` 파일로 확인.

### 분석한 팩트

| 항목 | 값 |
|------|-----|
| EPS BoundingBox | `0 0 847 448` (pt 단위) |
| ImageMagick identify | 847×448 픽셀, 300 DPI |
| Ghostscript 출력 PDF MediaBox | `0 0 847.44 447.84` (pt) |
| printPostData rect (CSS px) | `x=37.78, y=888.19, w=755.89, h=1130.08` |
| overlay-image.ts 변환 (px→pt) | `w=566.92, h=847.56` (×0.75) |
| PDF 페이지 크기 (pdfHeightPt) | 1544.88 pt |

### 문제점

1. **`overlay-image.ts`의 `drawPage`**에서 `width: wPt, height: hPt`로 snippet을 rect 크기로 스케일링
   - snippet PDF는 소스 PDF 크기(847×448 pt)로 생성됨
   - `drawPage`의 `width=566.92, height=847.56`로 그리니 847→566.92로 축소됨

2. **`PX_TO_PT = 72/96 = 0.75`**가 올바른지 확인 필요
   - `deviceScaleFactor: 4` 환경에서 `getBoundingClientRect()`가 반환하는 값의 실제 단위
   - PDF 페이지 크기 1544.88 pt = 545.4mm — 323×470mm(예상)와 다름
   - 323mm×470mm = 916.54×1332.28 pt가 되어야 하는데 1544.88이 나옴
   - `page.pdf()`의 `width`/`height`가 mm 단위로 전달되지만, 결과 PDF의 pt 크기가 예상과 다름

### 근본 원인 추정

- `render-pdf.ts`에서 `page.pdf()`로 생성한 step1 PDF의 실제 페이지 크기가 예상(916.54×1332.28 pt)과 다름 (실제 1544.88 pt)
- `deviceScaleFactor: 4`가 `page.pdf()` 출력 크기에 영향을 줄 수 있음
- `PX_TO_PT` 비율이 PDF 페이지 크기와 printPostData rect 좌표계의 관계에 맞지 않을 수 있음

### 해결을 위해 확인해야 할 것

1. `step1-browser.pdf`의 MediaBox 확인
   - 예상: 323mm×470mm → 916.54×1332.28 pt
   - 실제: 1544.88 pt (높이) — 545.4mm, 예상보다 큼
   - `deviceScaleFactor: 4`가 `page.pdf()` 출력에 영향을 주는지
2. `printPostData`의 rect 좌표 단위 확인
   - CSS px vs 물리 px (deviceScaleFactor 영향)
3. `PX_TO_PT` 비율 검증
   - PDF 페이지 크기 / rect의 최대값으로 실제 비율 역산
   - 예: pdfHeightPt(1544.88) / documentHeightInPx(?) = 실제 비율

### 디버그 로그 위치

현재 디버그 로그가 포함된 파일:
- `src/process/post-process.ts` — `logger.debug('Overlay image', {...})`
- `src/lib/overlay-image.ts` — `logger.debug('Overlay coords', {...})`
- `src/lib/image-to-pdf-snippet.ts` — `logger.debug('Image meta', {...})`, `logger.debug('Size info', {...})`

문제 해결 후 디버그 로그 제거 필요.

---

## 주요 파일별 현재 상태

### `src/render/render-pdf.ts`

- Playwright chromium headless, `deviceScaleFactor: 4`
- HTML에 `x-layout-document` 주입, layout-element IIFE 스크립트 주입
- `ColorRegistry.getInstance().init(colorSet)`, `FontLoader.getInstance().init(fonts)` 호출
- `doc.data = documentData` → `doc.layout()` → `await doc.render()`
- `ColorRegistry.getInstance().colorMap`로 colorDict 획득
- `page.pdf({ width: '${widthMm}mm', height: '${heightMm}mm' })`로 PDF 생성
- 4단계: browser PDF → convertColor → convertPDF → postProcess

### `src/lib/inline-images.ts`

- `IMAGE/{uid}`, `AD/{uid}` URL 파싱
- DB에서 image/ad 레코드 조회 (extension, createdAt, version, media.companyUid)
- work 이미지(`{uid}.work.{version}.png`) 읽기 → base64 → `image.url`을 `data:image/png;base64,...`로 치환
- `image.id`에 원본 URL 저장
- 원본 이미지(`{uid}.{version}.{extension}`) 경로 → `realImages` 맵
- 반환: `{ documentData, realImages: Map<string, RealImageInfo> }`

### `src/lib/image-to-pdf-snippet.ts` (문제 파일)

- `getImageMeta()` — ImageMagick identify로 픽셀 크기/DPI 획득
- `convertToSourcePdf()` — EPS/PDF는 Ghostscript(`-dEPSCrop`), TIFF/JPG는 ImageMagick
- 소스 PDF의 `embeddedLayout.size()`로 실제 페이지 크기 획득
- snippet PDF 페이지 크기 = 소스 PDF 크기 (crop이 없을 때)
- clipping path 있으면 SVG path → PDF operator로 변환하여 clip 적용
- `drawPage`로 소스 PDF를 snippet 페이지에 그림
- **현재 코드**: 소스 PDF 크기(`srcWidthPt`/`srcHeightPt`) 사용

### `src/lib/overlay-image.ts` (문제 파일)

- `PX_TO_PT = 72 / 96`로 픽셀→pt 변환
- `rect.x * PX_TO_PT`, `rect.width * PX_TO_PT` 등으로 좌표 계산
- `imageToPdfSnippet()`으로 snippet PDF 생성
- `page.drawPage(embeddedPage, { x, y, width: wPt, height: hPt })`로 메인 PDF에 이미지 overlay
- **문제**: `wPt`(566.92)가 snippet 원본(847)보다 작아서 축소됨

### `src/process/post-process.ts` (문제 파일)

- `realImages` 맵에서 `data.id`로 원본 이미지 경로 찾기
- `storage.getPath(realInfo.storagePath)`로 절대 경로 획득
- `overlayImageOnPdf()` 호출 — `crop`으로 `data.x/y/width/height` 전달
- `drawBorder()`로 테두리 그리기

---

## 패키지 의존성

```json
{
  "dependencies": {
    "@paper-gen/core": "workspace:*",
    "@paper-gen/db": "workspace:*",
    "@paper-gen/storage": "workspace:*",
    "layout-element": "workspace:*",
    "pdf-lib": "^1.17.1",
    "playwright": "^1.58.0",
    "svg-path-parser": "^1.1.0"
  }
}
```

## 환경 변수

```
DATABASE_URL="postgresql://user:password@localhost:5432/paper-gen"
STORAGE_BASE_DIR="/path/to/storage"
```

## 실행 명령

```bash
pnpm -F @paper-gen/pdf-gen dev merge    # merge 작업 실행
pnpm -F @paper-gen/pdf-gen typecheck      # 타입 체크
pnpm -F @paper-gen/pdf-gen test           # 테스트
```