# @paper-gen/imaging — API

인쇄 워크플로우를 위한 이미지 처리 라이브러리. 클리핑 패스 추출, 마스크 렌더링, 색상 변환, PDF 조작, 이미지 메타데이터 조회, 포맷 변환 기능을 제공한다.

## 목차

- [모듈 구조](#모듈-구조)
- [EPS 모듈](#eps-모듈)
- [Image 모듈](#image-모듈)
- [PDF 모듈](#pdf-모듈)
- [의존성](#의존성)

---

## 모듈 구조

```
src/
├── color/              # 색상 변환 (CMYK ↔ RGB) — 현재 빈 모듈
├── eps/                # EPS 클리핑 패스/마스크 추출, SVG path 데이터 추출
│   ├── extract-clip-mask.ts
│   └── svg-path-data.ts
├── image/              # 이미지 메타데이터 조회, 포맷 변환, 마스크 PNG 렌더링
│   ├── image-meta.ts
│   ├── image-to-pdf.ts
│   └── masked-png.ts
├── lib/                # 내부 유틸리티 (isFileValid, quietUnlink — 비공개)
└── pdf/                # SVG→PDF operator 변환, 테두리 그리기
    ├── svg-to-pdf-ops.ts
    └── draw-border.ts
```

모든 함수는 `@paper-gen/imaging` 패키지에서 직접 import할 수 있다.

```ts
import { extractClipPathAsSvg, drawBorder, getImageMeta } from '@paper-gen/imaging';
```

---

## EPS 모듈

### `extractClipPathAsSvg(sourceFilePath: string): Promise<string | null>`

이미지 파일에서 클리핑 패스를 추출하여 임시 SVG 파일로 저장한다.

**추출 순서:**
1. **ImageMagick 8BIM** — Photoshop 클리핑 패스 메타데이터 추출 (TIFF, PSD 등)
2. **Inkscape vector 변환** — EPS/AI/PDF/SVG 파일의 벡터 패스 폴백

결과 SVG는 `fill`, `stroke`, `style` 속성이 제거되어 순수 opacity mask로 사용할 수 있다.

**@param** `sourceFilePath` — 원본 이미지 파일 절대 경로
**@returns** 생성된 임시 SVG 파일 경로. 클리핑 패스가 없으면 `null`. 호출자가 사용 후 삭제해야 한다.
**@throws** 없음 — 모든 에러는 catch되어 `null` 반환.

### `extractMaskChannelAsSvg(sourceFilePath: string): Promise<string | null>`

이미지의 추가 마스크 채널을 추출하여 SVG로 변환한다.

컬러스페이스를 식별하고 모든 채널을 분리한 후, 표준 채널 수(CMYK=4, RGB=3, Grayscale=1)를 초과하는 추가 채널을 마스크로 사용한다. 추가 채널은 threshold + negate 처리 후 Potrace로 SVG 트레이싱된다.

**@param** `sourceFilePath` — 원본 이미지 파일 절대 경로
**@returns** 생성된 임시 SVG 파일 경로. 추가 채널이 없으면 `null`. 호출자가 사용 후 삭제해야 한다.
**@throws** 없음 — 모든 에러는 catch되어 `null` 반환.

### `extractSvgPathData(svgFilePath: string): Promise<string | null>`

SVG 파일에서 `<path>` 요소의 `d` 속성값을 추출한다.

`<path d="...">` 패턴을 먼저 찾고, 못 찾으면 일반 `d="..."` 패턴으로 폴백한다.

**@param** `svgFilePath` — SVG 파일 절대 경로
**@returns** `d` 속성값 문자열, 또는 `null` (파일 읽기/매칭 실패 시)

---

## Image 모듈

### `getImageMeta(inputPath: string): Promise<ImageMeta>`

ImageMagick `identify`로 이미지 메타데이터(픽셀 크기 + DPI)를 조회한다.

첫 번째 프레임(`[0]`)의 너비, 높이, 가로 해상도를 반환한다. 해상도가 centimeter 단위면 DPI로 변환한다(`× 2.54`). 조회 실패 시 `{ width: 0, height: 0, dpi: 72 }`를 반환한다.

**@param** `inputPath` — 이미지 파일 절대 경로
**@returns** `{ width, height, dpi }`

```ts
type ImageMeta = {
  width: number;   // 픽셀
  height: number;  // 픽셀
  dpi: number;     // DPI
};
```

### `convertImageToPdf(inputPath: string, outputPath: string, originalDpi: number): Promise<void>`

이미지 파일(EPS/PDF/TIFF/JPG 등)을 단일 페이지 PDF로 변환한다.

- **EPS/PDF**: Ghostscript(`gs`)로 변환 (`-dEPSCrop`, `-dPDFSETTINGS=/prepress`)
- **기타(TIFF/JPG/PNG)**: ImageMagick `magick`으로 변환 (CMYK, ZIP 압축, trimbox)

**@param** `inputPath` — 원본 이미지 파일 절대 경로
**@param** `outputPath` — 변환된 PDF 파일 경로
**@param** `originalDpi` — ImageMagick 래스터화 시 사용할 DPI
**@throws** `{Error}` Ghostscript 또는 ImageMagick 실행 실패 시

### `renderMaskedPng(inputPath: string, outputPath: string): Promise<string>`

소스 이미지(AI/PDF/EPS/SVG/TIFF 등)를 마스크가 적용된 PNG로 렌더링한다.

**마스크 추출 순서:**
1. 클리핑 패스 (`extractClipPathAsSvg`)
2. 마스크 채널 (`extractMaskChannelAsSvg`)

마스크가 발견되면 ImageMagick `CopyOpacity` compose operator로 합성한다. 마스크가 없으면 첫 번째 프레임을 PNG로 직접 변환한다.

출력 PNG는 최대 압축 설정(`compression-filter=5`, `compression-level=9`, `compression-strategy=1`)을 사용한다.

**@param** `inputPath` — 원본 이미지 파일 절대 경로
**@param** `outputPath` — 출력 PNG 파일 절대 경로 (명시적으로 지정해야 함)
**@returns** `outputPath` (성공 시)
**@throws** `{Error}` PNG 생성 실패 시

---

## PDF 모듈

### `transformSvgPathToPdfOps(d: string, transX: (x: number) => number, transY: (y: number) => number): PDFOperator[]`

SVG path `d` 속성을 pdf-lib `PDFOperator[]`로 변환한다.

`svg-path-parser`로 파싱 후 `makeAbsolute`로 절대 좌표로 변환하고, 각 커맨드(M/L/C/Q/Z)를 대응되는 PDF operator로 변환한다. `transX`/`transY` 변환 함수를 즉시 적용하여 Y축 뒤집기와 오프셋을 처리하므로 결과 operator는 페이지에 바로 사용할 수 있다.

Quadratic Bezier(Q)는 Cubic Bezier(C)로 변환된다.

**@param** `d` — SVG path `d` 속성 문자열
**@param** `transX` — X 좌표 변환 함수 (좌표계 변환용)
**@param** `transY` — Y 좌표 변환 함수 (Y축 뒤집기 + 오프셋)
**@returns** pdf-lib `PDFOperator[]`. 파싱 실패 또는 빈 입력이면 빈 배열.

### `drawBorder(page: PDFPage, config: DrawBorderConfig): void`

PDF 페이지에 박스 테두리를 그린다.

`rect`는 CSS 픽셀 단위의 박스 위치/크기이며, `width`는 mm 단위의 테두리 두께다. 내부에서 각 단위를 pt로 변환한다.

테두리는 상/하/좌/우 4개의 선분으로 그려지며, `LineCapStyle.Butt`를 사용한다. `style`이 `'dashed'` 또는 `'dotted'`면 `dashArray`를 설정한다.

**@param** `page` — 테두리를 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
**@param** `config` — 테두리 설정

```ts
type DrawBorderConfig = {
  color: CMYKColor;              // { c, m, y, k } (0~255)
  rect: { x: number; y: number; width: number; height: number };  // CSS px
  style: 'solid' | 'dashed' | 'dotted';
  width: { top: number; bottom: number; left: number; right: number };  // mm
};
```

---

## 의존성

### 런타임

| 패키지           | 용도                                              |
| ---------------- | ------------------------------------------------- |
| `@paper-gen/core` | 로거 (`createLogger`)                              |
| `pdf-lib`         | PDF operator 생성, 테두리 그리기                  |
| `svg-path-parser` | SVG path `d` 속성 파싱                            |

### 외부 CLI 도구

이 패키지의 함수들은 다음 CLI 도구들을 내부적으로 호출한다. 시스템에 설치되어 있어야 한다.

| 도구        | 사용 함수                                                            |
| ----------- | -------------------------------------------------------------------- |
| ImageMagick | `extractClipPathAsSvg`, `extractMaskChannelAsSvg`, `getImageMeta`, `convertImageToPdf`, `renderMaskedPng` |
| Ghostscript | `convertImageToPdf` (EPS/PDF 입력 시)                                |
| Inkscape    | `extractClipPathAsSvg` (벡터 폴백)                                    |
| Potrace     | `extractMaskChannelAsSvg` (PBM → SVG 트레이싱)                       |