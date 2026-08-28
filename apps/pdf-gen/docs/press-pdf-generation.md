# Press PDF 생성 가이드

이 문서는 `paper-gen` 프로젝트의 `apps/pdf-gen` CLI 중 **press** 브랜치가 `DocumentData`(레이아웃 JSON)에서 인쇄용 CMYK PDF를 만들어내는 전체 과정을 설명한다. 이 문서만으로 시스템을 처음부터 다시 구현할 수 있을 정도의 세부 사항을 담고 있으며, 코드, 명령어, 좌표 변환, 데이터 흐름을 모두 포함한다.

---

## 1. 개요

`pdf-gen` CLI는 세 가지 브랜치를 가지고 있다.

- `press` — `DocumentData`로부터 고품질 인쇄용 CMYK PDF 생성
- `pdf` — 스크린/배포용 PDF 생성(이 문서에서 다루지 않음)
- `tiff` — press PDF로부터 판별 TIFF 생성(이 문서에서 다루지 않음)

`press` 브랜치의 핵심 목표는 다음과 같다.

1. DB에서 인쇄 대상 `PrintControl` 행을 조회한다.
2. 레이아웃 JSON, 폰트, 색상, 이미지를 로드한다.
3. Node.js에서 `layout-element`의 `DocumentEngine`을 직접 구동해, 글자/이미지/박스 단위의 렌더링 좌표(mm)를 추출한다.
4. 추출된 좌표를 바탕으로 `pdf-lib`와 외부 이미징 도구를 사용해 CMYK PDF를 직접 그린다.
5. 완성된 PDF를 스토리지와 출력 대상(LOCAL/FTP)에 저장한다.
6. 다음 단계(PDF/TIFF/COMPLETE)로 상태를 전이한다.

아래는 전체 파이프라인을 한눈에 보여주는 흐름도다.

```
┌─────────────────┐
│  fetchPrintControl('INIT')  │  DB에서 가장 오래된 INIT 상태 행 조회
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ updateStatus(PRESS_PDF_GEN) │  상태를 인쇄 PDF 생성 중으로 변경
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ readPrintControlFile()      │  storage에서 layout JSON 읽기
└────────┬────────┘
         │
         ▼
┌─────────────────┐     ┌──────────────┐     ┌──────────────┐
│ loadFonts()     │     │ loadColors() │     │ inlineImages │
└────────┬────────┘     └──────┬───────┘     └──────┬───────┘
         │                    │                    │
         └────────────────────┼────────────────────┘
                              ▼
              ┌───────────────────────────────┐
              │ extractPostData()              │
              │ (DocumentEngine, Node.js)      │
              │  └─ printPostData 추출 (mm)   │
              └───────────────┬───────────────┘
                              │
                              ▼
              ┌───────────────────────────────┐
              │ renderPdf()                    │
              │ (pdf-lib + @paper-gen/imaging) │
              │  └─ text / image / border 그림 │
              └───────────────┬───────────────┘
                              │
                              ▼
              ┌───────────────────────────────┐
              │ storage.writeRaw()            │
              │ press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf
              └───────────────┬───────────────┘
                              │
              ┌───────────────┴───────────────┐
              │ output.enablePressPdf === true │
              │   AND pressPdfTarget.type === LOCAL
              ▼
   ┌────────────────────────────────┐
   │ output/{companyUid}/press/{filename}.pdf
   └────────────────────────────────┘
                              │
                              ▼
              ┌───────────────────────────────┐
              │ updateStatus(PDF|TIFF|COMPLETE)
              │ enablePdf → PDF, enableTiff → TIFF, else COMPLETE
              └───────────────────────────────┘
```

전체 진입점은 `apps/pdf-gen/src/press/press.ts`의 `runPress()`다. 이 함수는 무한프 안에서 `fetchPrintControl('INIT')`을 반복 호출하고, 대상이 있으면 `generatePressPdf()`를 실행한다.

```typescript
// apps/pdf-gen/src/press/press.ts
export const runPress = async (): Promise<void> => {
  for (;;) {
    const target = await fetchPrintControl('INIT');
    if (target === null) {
      logger.log('No pending press work. Waiting 30s...');
      await sleep(30_000);
      continue;
    }

    try {
      await generatePressPdf(target);
    } catch (error) {
      logger.error('Press PDF generation failed', { uid: target.uid, error });
      await updateStatusWithError(target.uid, target.version);
    }
  }
};
```

---

## 2. 단계별 상세 설명

### 2.1 PrintControl 조회

`apps/pdf-gen/src/lib/print-control.ts`의 `fetchPrintControl(status)`는 `prisma.printControl.findFirst()`로 가장 오래된 대상을 가져온다. 정렬 기준은 `pressedAt ASC`이며, 한 번에 1건만 조회한다. 조회 시 다음 관계를 모두 `select`한다.

- `publish` → `pubDate`, `media` → `companyUid`, `mediaId`
- `edition` → `id`(`editionId`)
- `plan` → `page`, `colorType`, `section` → `code`, `region` → `code`
- `adRegion` → `code`
- `output` → `enablePdf`, `enablePressPdf`, `enableTiff`, `pdfTarget`, `pressPdfTarget`, `tiffTarget`

반환 타입 `PrintControlTarget`은 다음 필드를 포함한다.

```typescript
export type PrintControlTarget = {
  uid: string;
  version: number;
  companyUid: string;
  pubDate: string;          // YYYYMMDD
  output: PrintControlOutput | null;
  mediaId: number;
  editionId: number;
  sectionCode: string;
  regionCode: string;
  adRegionCode: string | null;
  page: number;
  colorType: ColorType;     // 지면 색상 타입 (plan.colorType) — TIFF 분판 CMYK/GRAY 분기에 사용
};
```

`version`은 낙관적 락으로 사용된다. `updateStatus()`는 반드시 `where: { uid, version }`으로 갱신한다. `version`이 맞지 않으면 다른 워커가 이미 처리한 것이므로 무시된다.

### 2.2 상태 업데이트

`generatePressPdf()`가 시작되면 즉시 `updateStatus(target.uid, 'PRESS_PDF_GEN', target.version)`를 호출한다. 마지막에는 `enablePdf`, `enableTiff` 플래그에 따라 다음 상태를 결정한다.

```typescript
const nextStatus: PrintStatus =
  target.output?.enablePdf === true ? 'PDF'
    : target.output?.enableTiff === true ? 'TIFF'
      : 'COMPLETE';
```

오류 발생 시 `updateStatusWithError()`는 `version` 조건 없이 `status: 'ERROR'`로 설정한다. 단, 이 함수 내부에서도 실패하면 로그만 남기고 예외는 다시 던지지 않는다.

### 2.3 PrintControl 파일 읽기

`readPrintControlFile(target)`는 스토리지에서 `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json` 경로의 파일을 읽고, `JSON.parse()`로 `DocumentData`로 변환한다.

```typescript
const dir = buildStorageDir('print-control', target.companyUid, { pubDate: target.pubDate });
const fileName = `${target.uid}.${target.version}.json`;
const relativePath = join(dir, fileName);
const buffer = await storage.read(relativePath);
return JSON.parse(buffer.toString('utf-8')) as DocumentData;
```

### 2.4 폰트/색상/이미지 로드

세 가지 리소스를 순차적으로 로드한다.

#### 2.4.1 폰트 로드

`loadFonts(companyUid)`는 `FontInfo` 테이블에서 `isUse = true`인 행을 `sort ASC`로 가져온다. 각 폰트 파일은 `buildStoragePath('font', companyUid, fontInfo.uid, fontInfo.extension)` 경로에서 읽고, `base64` 문자열로 변환한다.

```typescript
const fonts: FontEntry[] = [];
for (const fontInfo of fontInfos) {
  const relativePath = buildStoragePath('font', companyUid, fontInfo.uid, fontInfo.extension);
  const buffer = await storage.read(relativePath);
  fonts.push({
    family: fontInfo.name,
    weight: 400,
    style: 'normal',
    base64Data: buffer.toString('base64'),
  });
}
```

`FontEntry`는 다음과 같이 정의된다.

```typescript
export type FontEntry = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  base64Data: string;
};
```

현재 구현에서는 모든 폰트의 `weight`를 400, `style`을 `'normal'`로 고정한다. 이는 `FontInfo` 스키마에 `weight`/`style` 컬럼이 아직 없기 때문이다. 추후 스키마가 확장되면 이 값을 동적으로 채워야 한다.

#### 2.4.2 색상 로드

`loadColors(companyUid)`는 `ColorInfo` 테이블에서 `isUse = true`인 행을 조회하고, `name`을 키로 하는 `Record<string, CMYKColor>`를 만든다. 값 범위는 `0 ~ 255`다.

```typescript
const colorSet: ColorSet = {};
for (const color of colorInfos) {
  colorSet[color.name] = {
    c: color.cyan,
    m: color.magenta,
    y: color.yellow,
    k: color.black,
  };
}
```

#### 2.4.3 이미지 인라인

`inlineImages(documentData, companyUid)`는 `DocumentData`를 순회하며 `ImageData.url`이 `IMAGE/{uid}` 또는 `AD/{uid}` 형태인 노드를 찾는다. 이 URL을 두 가지 방식으로 처리한다.

1. **엔진 렌더링용 base64 치환**
   - `Image` 또는 `Ad` 테이블에서 해당 UID의 메타데이터(확장자, 버전, 소속 회사)를 조회한다.
   - 회사 UID가 일치하지 않으면 무시한다.
   - `buildStorageDir('image' | 'ad', companyUid, { createdAt })` 아래의 `{uid}.work.{version}.png` 파일을 읽어 base64로 변환한다.
   - `image.url`을 `data:image/png;base64,...`로 교체한다.
   - `image.id`를 원본 URL 문자열로 설정한다.(`printPostData`에서는 `data.id`로 원본 식별자를 얻기 위함)

2. **인쇄 후처리용 실제 이미지 경로 수집**
   - 같은 UID를 이용해 `{uid}.{version}.{extension}` 파일의 상대 스토리지 경로를 조회한다.
   - `realImages` 맵에 `originalUrl → { uid, type, storagePath }` 형태로 저장한다.

```typescript
export type RealImageInfo = {
  uid: string;
  type: 'image' | 'ad';
  storagePath: string;
};
```

`inlineImages()`는 `DocumentData`를 in-place로 변경하며, 변경 후의 `documentData`와 `realImages` 맵을 함께 반환한다.

```typescript
const { documentData: inlinedDoc, realImages } = await inlineImages(documentData, target.companyUid);
```

---

## 3. printPostData 추출 (DocumentEngine, Node.js)

이 단계는 전체 파이프라인에서 가장 중요한 부분이다. Node.js 환경에서 `layout-element`의 `DocumentEngine`을 직접 구동해 레이아웃을 계산한 뒤, 각 요소의 렌더링 좌표(mm), 글자별 좌표, 폰트, 장평, CMYK 색상을 추출한다.

구현은 엔진 계층만으로 printPostData를 생성한다. 모든 좌표 단위는 **mm**이며, 엔진의 그리드/메트릭 계산 결과가 정답 기준이 된다.

### 3.1 엔진 초기화

`apps/pdf-gen/src/press/extract-post-data.ts`의 `extractPostData()`는 순수 Node.js에서 동작한다. `layout-element`의 Node.js 호환 엔진 구현체(`FontLoaderEngineImpl`, `ColorRegistryEngineImpl`)를 가져와 리소스를 주입한다.

```typescript
import {
  DocumentEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  type DocumentData,
  type PrintPostData,
  type CMYKColorSet,
  type Font,
} from 'layout-element/engine';

const colorRegistry = ColorRegistryEngineImpl.create();
colorRegistry.init(colorSet);            // CMYKColorSet (0~255) 주입

const fontLoader = FontLoaderEngineImpl.create();
const fontInputs: Font[] = fonts.map((f) => ({
  family: f.family,
  weight: f.weight,
  style: f.style,
  base64Data: f.base64Data,              // base64 폰트 데이터
}));
await fontLoader.init(fontInputs);       // opentype.js로 폰트 파싱
```

- `ColorRegistryEngineImpl`은 색상 이름 → CMYK 값 조회만 제공하는 경량 레지스트리다. `color.json`을 fetch하지 않고 주입된 `colorSet`만 사용한다.
- `FontLoaderEngineImpl`은 `FontFace`/`document.fonts` 의존성을 제거하고 opentype.js 파싱만 수행한다. `init()`은 base64를 디코딩해 `opentype.parse()`로 글리프 메트릭을 준비하며, 개별 폰트 파싱 실패는 해당 폰트만 조용히 건너뛴다.

### 3.2 DocumentEngine 구동

```typescript
const engine = DocumentEngine.create(documentData, fontLoader, colorRegistry, undefined);
// ESM 환경에서 필수 — layout() 전에 pngjs 사전 로드
engine.childrenData = documentData.children ?? [];
await engine.prepareImageDecoder();
engine.layout();

const postData = engine.printPostData;
logger.log('printPostData extracted', { items: postData.length });

return { postData };
```

- `DocumentEngine.create(data, fontLoader, colorRegistry, ppm?)`의 마지막 `ppm` 인자는 옵셔널이며 엔진 연산에 사용되지 않는다.
- `prepareImageDecoder()`는 Node.js에서 base64 data URI(`data:image/png;base64,...`)를 RGBA 픽셀로 디코딩할 `pngjs` 모듈을 미리 로드한다. ESM/번들 환경에서는 동기 `require`가 실패하므로 `module.createRequire` → dynamic import 순으로 폴백한다. `layout()` 전에 반드시 호출해야 `ImageEngine`이 이미지 픽셀 데이터를 얻을 수 있다.
- `engine.layout()`은 `DocumentData`의 박스 트리를 재귀적으로 계산해 `BoxEngine`/`ParagraphEngine`/`ImageEngine`/`TableEngine` 트리를 구축한다.

### 3.3 printPostData 배열의 구조

`engine.printPostData`는 평탄한 배열이며, 요소는 z-index **오름차순**으로 정렬되어 있다. PDF는 나중에 그린 것이 위에 렌더링되므로, 이 순서를 그대로 그리면 뒤 요소가 앞 요소를 덮는다 — 이 때문에 §4.2의 2-pass 처리가 필요하다.

모든 좌표·크기 단위는 **mm**다. pt 변환은 render-pdf.ts에서 수행한다.

`PrintPostData`의 타입은 `packages/layout-element/src/types/print/post-data.type.ts`에 정의되어 있다.

```typescript
export type PrintPostDataRect = {
  x: number;        // mm (문서 기준 절대)
  y: number;        // mm (문서 기준 절대)
  width: number;    // mm
  height: number;   // mm
};

export type PrintPostDataChar = {
  char: string;
  rect: PrintPostDataRect;
  fontFamily: string;    // FontLoader에 등록된 family 이름
  fontSize: number;      // mm
  fontWeight: number;    // 예: 400, 700
  widthRatio: number;    // 장평 비율, 예: 0.9
  letterSpacing: number; // 자간 (em)
  spaceRatio: number;    // 공백 너비 비율 (em)
  color: CMYKColor;      // ColorRegistry에서 조회한 값
};

export type PrintPostBorderEdge = {
  direction: 'horizontal' | 'vertical';
  x: number;          // mm (절대)
  y: number;          // mm (절대)
  length: number;     // mm
  width: number;      // mm (보더 두께)
  color: CMYKColor;
  style: 'solid' | 'dotted' | 'dashed';
  lineIndex: number;  // 그리드 라인 인덱스 — 외곽/내부 보더 정렬용
};

export type PrintPostDiagonal = {
  direction: 'tl-br' | 'tr-bl';
  x1: number;  // mm (절대)
  y1: number;  // mm (절대)
  x2: number;  // mm (절대)
  y2: number;  // mm (절대)
  width: number; // mm (선 두께)
  color: CMYKColor;
};

export type PrintPostData<T = BoxData | ImageData | ParagraphData | TableData | TableRowData | TableCellData> = {
  color?: CMYKColor;
  backgroundColor?: CMYKColor;       // box / td 배경색
  backgroundOpacity?: number;         // box / td 배경 투명도 (0~1)
  data: T;
  rect: PrintPostDataRect;
  chars?: PrintPostDataChar[];        // paragraph만 사용
  borderEdges?: PrintPostBorderEdge[]; // table만 사용
  tableRowCount?: number;             // table만 사용 — 보더 외곽 판정용
  tableColCount?: number;             // table만 사용 — 보더 외곽 판정용
  diagonals?: PrintPostDiagonal[];     // td만 사용
};
```

타입 참고: `fontSize`는 mm 단위 숫자, `fontWeight`는 숫자이며, `letterSpacing`, `spaceRatio`, `lineIndex`, `tableRowCount`, `tableColCount` 필드를 함께 제공한다.

### 3.4 엔진별 printPostData 생성 방식

각 엔진 클래스가 자신의 `printPostData` getter를 구현하고 있으며, DOM 없이 엔진 데이터만으로 좌표를 생성한다.

#### 3.4.1 DocumentEngine

`DocumentEngine.printPostData`는 자식 BoxEngine을 z-index 오름차순으로 정렬해 순회하며 각 박스의 `printPostData`를 펼친다.

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('DocumentEngine');
  const data: PrintPostData[] = [];
  const sorted = [...this._childBoxEngines].sort((a, b) => a.zIndex - b.zIndex);
  for (const boxEngine of sorted) {
    data.push(...boxEngine.printPostData);
  }
  return data;
}
```

`layout()` 호출 후 데이터가 변경되었으면(`_dirty`) `createDirtyError`를 던진다. 모든 엔진 getter가 동일하게 dirty 체크를 수행한다.

#### 3.4.2 BoxEngine

`BoxEngine.printPostData`는 자신의 항목(테두리 색 `color`, 배경색 `backgroundColor`/`backgroundOpacity`, rect)을 먼저 push하고, 자식 엔진을 z-index 오름차순으로 정렬해 재귀적으로 펼친다. 자식 타입에 따라 `BoxEngine`/`ParagraphEngine`/`ImageEngine`/`TableEngine`으로 분기한다.

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('BoxEngine');
  const data: PrintPostData[] = [];

  const doc = this._findDocumentEngine();
  const colorRegistry = doc?._colorRegistry;

  const rect = this.absRect;
  data.push({
    color: this._data.borderColor && colorRegistry
      ? colorRegistry.get(this._data.borderColor)
      : undefined,
    backgroundColor: this._data.backgroundColor && colorRegistry
      ? colorRegistry.get(this._data.backgroundColor)
      : undefined,
    backgroundOpacity: this._data.backgroundOpacity ?? 1,
    data: this.extractData,
    rect: {
      x: rect.absLeft,
      y: rect.absTop,
      width: rect.absWidth,
      height: rect.absHeight,
    },
  });

  const sorted = [...this._childEngines].sort((a, b) => {
    const az = a instanceof BoxEngine ? a.zIndex : 0;
    const bz = b instanceof BoxEngine ? b.zIndex : 0;
    return az - bz;
  });
  for (const child of sorted) {
    if (child instanceof BoxEngine) data.push(...child.printPostData);
    else if (child instanceof ParagraphEngine) data.push(...child.printPostData);
    else if (child instanceof ImageEngine) {
      data.push(...child.buildPrintPostData(this.contentAbsRect));
    }
    else if (child instanceof TableEngine) {
      data.push(...child.printPostData);
    }
  }

  return data;
}
```

rect는 `absRect`(문서 기준 절대 mm 좌표)에서 온다. 좌표가 px가 아닌 mm임에 주의한다.

#### 3.4.3 ParagraphEngine

`ParagraphEngine.printPostData`는 `buildParagraphPrintPostData()`를 호출해 문단 전체 rect와 각 글자의 `chars` 배열을 생성한다. DOM이 없으므로 `columnContents`(엔진이 계산한 컬럼/라인/part 구조)를 직접 순회한다.

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('ParagraphEngine');
  const cr = this._resources.colorRegistry;
  const fl = this._resources.fontLoader;
  const parentAbsRect = this._data.parentAbsRect;
  return buildParagraphPrintPostData(
    this, cr, fl,
    this.extractData,
    parentAbsRect.absLeft, parentAbsRect.absTop,
    this._inheritStyle?.parentWidth ?? 0,
    this._inheritStyle?.parentHeight ?? 0,
  );
}
```

`buildParagraphPrintPostData()`의 핵심 로직은 다음과 같다.

```typescript
for (let colIdx = 0; colIdx < columnContents.length; colIdx++) {
  const col = columnContents[colIdx];
  // 컬럼 좌측 오프셋 계산 (columnWidths/gaps 누적)
  for (let li = 0; li < col.length; li++) {
    const lineData = col[li];
    // 컬럼 높이 초과 라인(오버플로우)은 break로 제외
    if (effectiveColumnHeightMm > 0 && visibleLineIndex * lineHeightMm >= effectiveColumnHeightMm) break;

    const { textBlockStyle } = lineData;
    const colorName = textBlockStyle?.color ?? textStyle?.color ?? inheritStyle?.color;
    const cmyk = colorName !== undefined
      ? colorRegistry.get(colorName)
      : { c: 0, m: 0, y: 0, k: 255 };   // 미지정 시 K100 검정

    // 라인 상단 y = 문단 절대 y + 정렬 오프셋 + 라인 인덱스 × 행간
    const lineTopMm = absTopMm + alignOffsetMm + visibleLineIndex * lineHeightMm;

    for (const part of lineData.parts) {
      // charOffsets: 라인 내 각 글자의 x 오프셋(mm)
      for (let j = stripStart; j < stripEnd; j++) {
        const charOffsetMm = charOffsets?.[j - stripStart] ?? 0;
        const charXMm = colLeftMm + partAbsLeftMm + charOffsetMm;

        const { swidth } = engine.getCharWidths(char, textBlockStyle);

        chars.push({
          char,
          rect: { x: charXMm, y: lineTopMm, width: charWidthMm, height: charHeightMm },
          fontFamily: fontLoader.getFontFamily(charFontFamilyName),
          fontSize: fontSizeMm,
          fontWeight: textBlockStyle?.fontWeight ?? textStyle?.fontWeight ?? inheritStyle?.fontWeight ?? 400,
          widthRatio: engine.widthRatio,
          letterSpacing: engine.effectiveTextStyle.letterSpacing!,
          spaceRatio: engine.spaceRatio,
          color: cmyk,
        });
      }
    }
    visibleLineIndex++;
  }
}
```

핵심 포인트는 다음과 같다.

- 오버플로우 라인(컬럼 높이 초과)은 `break`로 제외한다.
- `textBlockStyle.color` → `textStyle.color` → `inheritStyle.color` 순으로 색상을 찾고, 없으면 K100 검정을 사용한다.
- 각 글자의 x좌표는 `charOffsets`(엔진이 계산한 글자별 오프셋, mm)로 결정된다.
- 장평(`widthRatio`)은 엔진 레벨 값이며, 글자 폭은 `getCharWidths()`가 폰트 메트릭에서 계산한다.
- `fontFamily`는 `FontLoader.getFontFamily()`를 통해 내부 매핑된 이름으로 변환한다.

#### 3.4.4 ImageEngine

`ImageEngine`에는 `printPostData` getter가 없고 `buildPrintPostData(absRect)` 메서드만 있다. 부모 BoxEngine이 자신의 컨텐츠 영역(`contentAbsRect`)을 넘겨준다. 표시 rect를 `ImageData.x/y/width/height`(박스 내부 상대 좌표, mm)로 환산해 담는다.

```typescript
buildPrintPostData(absRect: AbsRect): PrintPostData[] {
  const display = this.displayRect;
  const x = display.absLeft - absRect.absLeft;
  const y = display.absTop - absRect.absTop;
  const width = display.absWidth;
  const height = display.absHeight;

  const base = this.extractData;
  const data: ImageData = {
    ...base,
    x, y, width, height,
  };

  return [{
    data,
    rect: { x: absRect.absLeft, y: absRect.absTop, width: absRect.absWidth, height: absRect.absHeight },
  }];
}
```

PDF 생성 단계에서는 `data.x/y/width/height`를 이용해 원본 이미지 내 잘라낼 영역(mm)을 계산한다.

#### 3.4.5 TableEngine

`TableEngine.printPostData`는 ① 테이블 전체 항목 + `borderEdges`, ② 각 셀의 td 항목(배경/대각선), ③ 셀 내부 box 항목 순으로 생성한다. `borderEdges`는 `TableBorderStore.toSegments()`가 border-collapse 규칙으로 해석한 선분을 부모 rect 기준 절대 mm 좌표로 변환한 것이다.

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('TableEngine');
  const data: PrintPostData[] = [];
  const colorRegistry = this._getColorRegistry();
  const parentAbsRect = this._parentBox.absRect;

  // 1. table 항목 + borderEdges
  const borderEdges: PrintPostBorderEdge[] = [];
  if (this._gridResolution && this._borderStore) {
    const segments = this._borderStore.toSegments(
      this._gridResolution.rowHeights,
      this._gridResolution.colWidths,
    );
    for (const seg of segments) {
      borderEdges.push({
        direction: seg.direction,
        x: parentAbsRect.absLeft + seg.x,
        y: parentAbsRect.absTop + seg.y,
        length: seg.length,
        width: seg.width,
        color: colorRegistry ? colorRegistry.get(seg.color) : { c: 0, m: 0, y: 0, k: 255 },
        style: seg.style,
        lineIndex: seg.lineIndex,
      });
    }
  }

  data.push({
    data: this._data,
    rect: { x: parentAbsRect.absLeft, y: parentAbsRect.absTop, width: parentAbsRect.absWidth, height: parentAbsRect.absHeight },
    borderEdges: borderEdges.length > 0 ? borderEdges : undefined,
    tableRowCount: this._gridResolution?.rowCount,
    tableColCount: this._gridResolution?.colCount,
  });

  // 2. 각 셀별 td 항목 + 내부 box printPostData
  for (const rowEngine of this._rowEngines) {
    for (const cellEngine of rowEngine.cellEngines) {
      // td 항목: backgroundColor, backgroundOpacity, diagonals
      // 대각선 끝점은 보더 안쪽 가장자리로 보정 (EDITING_TABLE.md 9.4 규칙)
      // ...
      data.push({
        backgroundColor: cellData?.backgroundColor && colorRegistry
          ? colorRegistry.get(cellData.backgroundColor)
          : undefined,
        backgroundOpacity: cellData?.backgroundOpacity,
        data: cellData ?? { type: 'td', children: [] },
        rect: { x: cellAbsRect.absLeft, y: cellAbsRect.absTop, width: cellAbsRect.absWidth, height: cellAbsRect.absHeight },
        diagonals: diagonals.length > 0 ? diagonals : undefined,
      });

      const boxEngine = cellEngine.boxEngine;
      if (boxEngine) {
        data.push(...boxEngine.printPostData);
      }
    }
  }

  return data;
}
```

- `borderEdges`의 각 엣지는 `direction`(horizontal/vertical), 시작 좌표(x/y, mm), 길이(length, mm), 두께(width, mm), 색상, 스타일, `lineIndex`(그리드 라인 인덱스)를 가진다.
- 대각선 끝점은 셀 경계에서 보더 두께만큼 안쪽으로 보정된다(외곽 면은 전체 두께, 내부 면은 절반 — EDITING_TABLE.md 9.4 정렬 규칙).
- td 항목에는 `diagonals`가 포함되며, `direction`이 `'tl-br'`이면 좌상단→우하단, `'tr-bl'`이면 우상단→좌하단이다. 복수 지정 가능(X 표시).

TR(TableRow)은 렌더링 항목(배경/테두리/내용)이 없으므로 `PrintPostData` 배열에 별도 항목이 추가되지 않는다.

### 3.5 extractPostData 종료

추출 단계에는 별도의 정리 작업이 없다. `engine.printPostData`에 접근하는 시점에 모든 엔진이 clean 상태여야 한다(dirty면 `createDirtyError` 발생).

---

## 4. PDF 렌더링 (pdf-lib)

`apps/pdf-gen/src/press/render-pdf.ts`의 `renderPdf()`는 `printPostData`를 받아 `pdf-lib`로 CMYK PDF를 생성한다.

### 4.1 페이지 생성과 폰트 임베딩

```typescript
const pdfDoc = await PDFDocument.create();
pdfDoc.registerFontkit(fontkit);

const page = pdfDoc.addPage([widthMm * MM_TO_PT, heightMm * MM_TO_PT]);
```

단위 변환 상수는 다음과 같다.

```typescript
const MM_TO_PT = 72 / 25.4;    // 1 mm = 2.834645... pt
```

printPostData의 모든 좌표가 mm 단위이므로 px 변환 상수(`PX_TO_PT = 72/96`)는 존재하지 않는다.

폰트는 `fonts` 배열을 순회하며 key(`family|weight`)별로 한 번만 임베딩한다.

```typescript
const embedFonts = async (pdfDoc: PDFDocument, fonts: FontEntry[]): Promise<FontCache> => {
  const cache: FontCache = new Map();
  for (const entry of fonts) {
    const key = buildFontKey(entry.family, entry.weight);
    if (cache.has(key)) continue;
    const buffer = Buffer.from(entry.base64Data, 'base64');
    const font = await pdfDoc.embedFont(buffer, { subset: true });
    cache.set(key, font);
  }
  return cache;
};
```

`subset: true`는 필요한 글리프만 포함시켜 파일 크기를 줄인다.

### 4.2 postData 처리 (2-pass)

`renderPdf()`는 `postData` 배열을 **두 번 순회**하여 처리한다. 이는 `postData`의 push 순서와 PDF 렌더링 순서(z-index)의 불일치를 해결하기 위함이다.

`postData`는 layout-element 엔진에서 `table → td → 셀 내부 box → paragraph/image` 순서로 push된다(테이블 항목이 셀 항목보다 먼저 온다). PDF에서는 나중에 그린 것이 위에 렌더링되므로, 단일 루프로 처리하면 **table border 위에 TD 배경이 덮이는 문제**가 발생한다. 이를 해결하기 위해:

1. **Pass 1 (배경)**: `td`와 `box`의 `backgroundColor`를 먼저 그린다. 테두리/내용 아래에 깔려야 하므로 가장 먼저 처리한다.
2. **Pass 2 (테두리 + 대각선 + 내용)**: `table`의 `borderEdges`, `td`의 `diagonals`, `box`의 `border`, `paragraph`의 `chars`, `image`를 그린다.

```typescript
// Pass 1: 배경색 (td, box)
for (const postItem of postData) {
  const type = postItem.data.type;

  if (type === 'td') {
    const { backgroundColor, backgroundOpacity, rect } = postItem as PrintPostData<TableCellData>;
    if (backgroundColor !== undefined) {
      drawBackground(page, {
        color: backgroundColor,
        rect,
        ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
      });
    }
  } else if (type === 'box') {
    const { data, rect, backgroundColor, backgroundOpacity } = postItem as PrintPostData<BoxData>;
    if (backgroundColor !== undefined) {
      drawBackground(page, {
        color: backgroundColor,
        rect,
        ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
      });
    }
  }
}

// Pass 2: 테두리 + 대각선 + 내용
for (const postItem of postData) {
  const type = postItem.data.type;

  if (type === 'table') {
    const tablePost = postItem as PrintPostData<TableData>;
    const { borderEdges, tableRowCount, tableColCount } = tablePost;
    if (borderEdges !== undefined && borderEdges.length > 0) {
      drawTableBorderEdges(page, {
        edges: borderEdges,
        rowCount: tableRowCount ?? 0,
        colCount: tableColCount ?? 0,
      });
    }
  } else if (type === 'td') {
    const { diagonals } = postItem as PrintPostData<TableCellData>;
    if (diagonals !== undefined && diagonals.length > 0) {
      drawDiagonals(page, { diagonals });
    }
  } else if (type === 'paragraph') {
    // → §4.3 글자 그리기
  } else if (type === 'image') {
    // → §4.4 이미지 그리기
  } else if (type === 'box') {
    // → §4.5 테두리 그리기
  }
}
```

`tr` 타입은 `printPostData` 배열에 항목으로 추가되지 않는다(TableEngine이 셀 항목을 직접 생성하므로), 처리 분기에 없다.

### 4.3 글자 그리기

`printPostData` 중 `data.type === 'paragraph'`인 항목은 `chars` 배열을 순회하며 글자를 그린다. 핵심은 글자별 `rect`를 PDF 좌표계로 변환하고, 장평(`widthRatio`)이 1이 아닐 때는 `scale` 변환을 사용하는 것이다.

```typescript
const drawParagraphChars = (
  page: ReturnType<PDFDocument['addPage']>,
  cache: FontCache,
  chars: PrintPostDataChar[],
): void => {
  const { height: pdfHeightPt } = page.getSize();
  for (const c of chars) {
    const font = resolveFont(cache, c.fontFamily, c.fontWeight);
    const fontSizePt = c.fontSize * MM_TO_PT;
    const ascent = font.heightAtSize(fontSizePt, { descender: false });
    const color = cmyk(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255);

    const xPt = c.rect.x * MM_TO_PT;
    const yTopPt = c.rect.y * MM_TO_PT;
    const yPt = pdfHeightPt - yTopPt - ascent;

    if (c.widthRatio !== 1) {
      // ⚠️ 0.95 보정 계수 — 절대 임의로 제거/변경하지 말 것.
      // opentype.js가 계산한 글리프 너비(width)와 pdf-lib이 실제 PDF에
      // 렌더링한 글리프 너비 사이에는 약 5% 오차가 존재한다. 장평(widthRatio)을
      // 그대로 적용하면 엔진이 계산한 글자 폭과 PDF에 그려진 글자 너비가
      // 어긋나 줄바꿈/정렬이 틀어진다. 이 오차를 보정하기 위해 widthRatio에
      // 0.95를 곱해 PDF 렌더링 너비를 엔진 계산값에 맞춘다.
      // 상세한 배경과 검증 과정은 본 절 §4.3.1 참조.
      page.pushOperators(
        pushGraphicsState(),
        translate(xPt, yPt),
        scale(c.widthRatio * 0.95, 1),
      );
      page.drawText(c.char, {
        x: 0,
        y: 0,
        size: fontSizePt,
        font,
        color,
      });
      page.pushOperators(popGraphicsState());
    } else {
      page.drawText(c.char, {
        x: xPt,
        y: yPt,
        size: fontSizePt,
        font,
        color,
      });
    }
  }
};
```

좌표 변환 설명.

- `xPt = rect.x * MM_TO_PT` — 문서 기준 절대 mm x를 PDF pt로 변환. PDF도 좌측 기준이므로 그대로 사용한다.
- `yTopPt = rect.y * MM_TO_PT` — 문서 기준 절대 mm y를 PDF pt로 변환.
- `yPt = pdfHeightPt - yTopPt - ascent` — PDF는 좌하단이 원점이므로 Y축을 뒤집는다. 여기서 `ascent`는 글자의 기준선 위 높이로, `font.heightAtSize(fontSizePt, { descender: false })`로 계산한다. 이렇게 하면 글자의 밑줄(baseline)이 PDF의 y좌표가 된다.

`fontSizePt = c.fontSize * MM_TO_PT`로 계산한다. `c.fontSize`는 엔진이 계산한 글자 크기(mm)다.

`widthRatio`가 1이 아닐 때의 처리는 매우 중요하다. 한글 인쇄에서는 글자 가로 폭을 조절하는 장평이 자주 사용된다. 엔진은 장평을 반영해 글자별 x 오프셋(`charOffsets`)을 계산한다. PDF에서는 `pushGraphicsState` → `translate` → `scale(widthRatio * 0.95, 1)` → `drawText(0, 0)` → `popGraphicsState` 순서로 동일한 효과를 낸다. 여기서 `scale(widthRatio * 0.95, 1)`은 x축만 압축하고 y축은 그대로 유지한다.

#### 4.3.1 `widthRatio * 0.95` 보정 계수 (절대 제거 금지)

`scale()`에 전달되는 `c.widthRatio * 0.95`에서 `0.95`는 **단순한 매직 넘버가 아니다.** 이 값은 opentype.js의 글리프 너비 계산과 pdf-lib의 실제 PDF 렌더링 간에 존재하는 체계적 오차를 보정하기 위한 값이며, 실험을 통해 도출되었다. **이유를 모른 채 제거하거나 다른 값으로 교체하면 안 된다.**

**왜 이 보정이 필요한가:**

1. `layout-element` 엔진은 문단을 컬럼/라인/part 구조로 계산하고, 장평(`widthRatio`)을 반영한 글자별 x 오프셋(`charOffsets`)과 글자 폭(`getCharWidths()`의 `swidth`)을 산출한다. 이 계산값이 "정답"이다. 줄바꿈 위치와 문단 정렬이 모두 이 계산값을 기준으로 결정된다.

2. PDF 렌더링 단계에서는 `pdf-lib`이 `drawText()`로 글리프를 그린다. `pdf-lib`은 폰트 파일의 글리프 메트릭을 opentype.js 파서로 읽어 글리프 너비를 계산하는데, 이 계산값이 엔진의 폰트 메트릭 계산 결과와 **약 5% 차이**가 난다. 이 차이는 opentype.js의 hinting/rounding 처리와 엔진의 메트릭 계산 파이프라인 차이에서 기인한다.

3. 장평이 관여하지 않을 때(`widthRatio === 1`)는 이 5% 오차가 눈에 띄지 않는다. 하지만 `widthRatio !== 1`인 경우, PDF의 `scale()` 연산자는 글리프의 *원본* 너비에 ratio를 곱한다. 원본 너비 자체가 엔진 계산값보다 5% 크므로, ratio를 그대로 곱하면 PDF에 그려진 글자 너비가 엔진이 계산한 글자 폭보다 약 5% 커진다. 이 어긋남이 문단 전체에 누적되면 줄바꿈 위치가 틀어지고, 자간이 벌어지거나, 텍스트 박스를 넘어서는 오버플로우가 발생한다.

4. `0.95`를 곱하면 `scale(widthRatio * 0.95, 1)`이 되어, PDF의 글리프 원본 너비 × widthRatio × 0.95 ≒ 엔진 계산 글자 폭 × widthRatio 가 성립한다. 즉 엔진 계산값을 기준으로 PDF 렌더링 너비를 맞추는 것이다.

**검증 방법:**

- 장평이 적용된 문단을 엔진 계산과 PDF 양쪽에서 렌더링한 뒤, 동일한 텍스트 라인의 시작 x좌표와 끝 x좌표를 비교한다.
- `0.95`를 제거하면 오버플로우가 발생하고, 너무 작게 잡으면(예: 0.90) 글자가 오버랩된다.
- 현재 `0.95`는 실험적으로 가장 오차가 적은 값으로 확인되었다. 폰트 교체나 opentype.js/pdf-lib 버전 변경 시 이 값 재검증이 필요하다.

**변경 시 주의:**

- 폰트 셋이 변경되면 글리프 너비 오차 비율도 달라질 수 있다. 이 값은 폰트 의존적이며, 새 폰트 도입 시 반드시 재검증해야 한다.
- `pdf-lib` 또는 `opentype.js` 메이저 버전 업그레이드 시에도 재검증이 필요하다.
- 주석(`render-pdf.ts`의 `drawParagraphChars()` 내)과 본 문서 양쪽에 이 보정값의 존재 이유를 명시해 두었다. 한쪽만 남기면 유지보수 중 누락될 수 있으므로 양쪽 모두 갱신해야 한다.

색상은 `pdf-lib`의 `cmyk()` 함수에 `0~1` 범위 값을 전달한다. `layout-element`의 `CMYKColor`는 `0~255` 범위이므로 각각 255로 나눈다.

```typescript
const color = cmyk(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255);
```

### 4.4 이미지 그리기

`data.type === 'image'`인 항목은 `overlayImageOnPdf()`를 호출해 처리한다. 이 함수는 `realImages` 맵에서 원본 이미지 경로를 찾고, 이를 `imageToPdfSnippet()`으로 PDF snippet으로 변환한 뒤 메인 PDF에 `drawPage()`로 덮어쓴다.

```typescript
} else if (type === 'image') {
  const { data, rect } = postItem as PrintPostData<ImageData>;
  if (data.id === undefined) continue;
  const realInfo = realImages.get(data.id);
  if (realInfo === undefined) continue;
  const absolutePath = storage.getPath(realInfo.storagePath);

  await overlayImageOnPdf({
    mainPdfDoc: pdfDoc,
    imagePath: absolutePath,
    rect,
    image: {
      x: data.x ?? 0,
      y: data.y ?? 0,
      width: data.width ?? 0,
      height: data.height ?? 0,
    },
  });
}
```

`data.id`는 `inlineImages()`에서 `originalUrl`로 설정된 값이다. 따라서 `realImages.get(data.id)`를 통해 원본 이미지 파일 경로를 찾는다.

`overlayImageOnPdf()`의 동작은 `apps/pdf-gen/src/lib/overlay-image.ts`에 있다.

```typescript
export const overlayImageOnPdf = async (config: OverlayConfig): Promise<void> => {
  let snippetPath: string | null = null;

  try {
    const page = config.mainPdfDoc.getPages()[0];
    if (page === undefined) {
      throw new Error('PDF document has no pages');
    }
    const { height: pdfHeightPt } = page.getSize();

    const rectXPt = config.rect.x * MM_TO_PT;
    const rectYPt = config.rect.y * MM_TO_PT;
    const rectWPt = config.rect.width * MM_TO_PT;
    const rectHPt = config.rect.height * MM_TO_PT;
    const overlayYpt = pdfHeightPt - rectYPt - rectHPt;

    const pageWidthMm = config.rect.width;
    const pageHeightMm = config.rect.height;

    snippetPath = await imageToPdfSnippet(config.imagePath, {
      pageWidthMm,
      pageHeightMm,
      imageX: config.image.x,
      imageY: config.image.y,
      imageWidth: config.image.width,
      imageHeight: config.image.height,
    });

    const snippetBuffer = fs.readFileSync(snippetPath);
    const snippetDoc = await PDFDocument.load(snippetBuffer);
    const embeddedPages = await config.mainPdfDoc.embedPages(snippetDoc.getPages());
    const embeddedPage = embeddedPages[0];
    if (embeddedPage === undefined) throw new Error('Failed to embed PDF page');

    page.drawPage(embeddedPage, {
      x: rectXPt,
      y: overlayYpt,
      width: rectWPt,
      height: rectHPt,
    });
  } catch (error) {
    throw error;
  } finally {
    if (snippetPath && fs.existsSync(snippetPath)) fs.unlinkSync(snippetPath);
  }
};
```

좌표 변환 요약.

- `rectXPt`, `rectYPt`, `rectWPt`, `rectHPt`는 mm rect를 PDF pt로 변환한다 (`MM_TO_PT`).
- `overlayYpt = pdfHeightPt - rectYPt - rectHPt` — PDF 좌하단 기준 y를 구한다.
- snippet 페이지 크기는 rect의 mm 값을 그대로 사용한다. `pageWidthMm = rect.width`.
- snippet 내부에서 이미지는 `imageX`, `imageY`, `imageWidth`, `imageHeight`(mm)만큼 잘라서 그린다.
- 완성된 snippet PDF 페이지를 메인 PDF에 `drawPage()`로 덮어쓴다.

이미지 처리에 대한 자세한 내용은 5장에서 다룬다.

### 4.5 테두리 그리기

Pass 2에서 처리되는 테두리는 세 가지 타입이 있다: box 테두리, table border edges, td 대각선.

#### 4.5.1 Box 테두리 (drawBorder)

`data.type === 'box'`이고 `border*Width`가 하나라도 있으며 `color`가 정의된 경우 `drawBorder()`를 호출한다. box 배경색은 Pass 1에서 이미 처리되었다.

```typescript
} else if (type === 'box') {
  const { data, rect, color } = postItem as PrintPostData<BoxData>;

  const hasBorder = color !== undefined
    && (data.borderTopWidth || data.borderBottomWidth || data.borderLeftWidth || data.borderRightWidth);
  if (hasBorder) {
    drawBorder(page, {
      color,
      rect,
      style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
      width: {
        top: data.borderTopWidth ?? 0,
        right: data.borderRightWidth ?? 0,
        bottom: data.borderBottomWidth ?? 0,
        left: data.borderLeftWidth ?? 0,
      },
    });
  }
}
```

`drawBorder()`는 `packages/imaging/src/pdf/draw-border.ts`에 있으며, 상/하/좌/우 4개의 선분을 그린다.

```typescript
const drawBorder = (page: PDFPage, config: DrawBorderConfig): void => {
  const { height: pdfHeightPt } = page.getSize();

  const baseW = config.rect.width * MM_TO_PT;
  const baseH = config.rect.height * MM_TO_PT;
  const baseX = config.rect.x * MM_TO_PT;
  const baseY = pdfHeightPt - (config.rect.y * MM_TO_PT) - baseH;

  const tTop = config.width.top * MM_TO_PT;
  const tBottom = config.width.bottom * MM_TO_PT;
  const tLeft = config.width.left * MM_TO_PT;
  const tRight = config.width.right * MM_TO_PT;

  const borderColor = cmyk(
    config.color.c / 255,
    config.color.m / 255,
    config.color.y / 255,
    config.color.k / 255,
  );

  const getDash = (thick: number): number[] => {
    if (config.style === 'dashed') return [thick * 3, thick * 1.5];
    if (config.style === 'dotted') return [thick, thick];
    return [];
  };

  const drawLine = (start: { x: number; y: number }, end: { x: number; y: number }, thick: number): void => {
    if (thick <= 0) return;
    const dash = getDash(thick);
    const drawOptions: Parameters<typeof page.drawLine>[0] = {
      start,
      end,
      thickness: thick,
      color: borderColor,
      lineCap: LineCapStyle.Butt,
    };
    if (dash.length > 0) {
      drawOptions.dashArray = dash;
    }
    page.drawLine(drawOptions);
  };

  drawLine(
    { x: baseX, y: baseY + baseH - (tTop / 2) },
    { x: baseX + baseW, y: baseY + baseH - (tTop / 2) },
    tTop,
  );

  drawLine(
    { x: baseX, y: baseY + (tBottom / 2) },
    { x: baseX + baseW, y: baseY + (tBottom / 2) },
    tBottom,
  );

  drawLine(
    { x: baseX + (tLeft / 2), y: baseY + tBottom },
    { x: baseX + (tLeft / 2), y: baseY + baseH - tTop },
    tLeft,
  );

  drawLine(
    { x: baseX + baseW - (tRight / 2), y: baseY + tBottom },
    { x: baseX + baseW - (tRight / 2), y: baseY + baseH - tTop },
    tRight,
  );
};
```

핵심 포인트.

- `rect`와 두께 모두 mm 단위이며 동일한 `MM_TO_PT` 상수를 사용한다.
- `LineCapStyle.Butt`를 사용해 선분 끝을 잘라내고, 모서리에서 삐져나오지 않도록 한다.
- `dashed`와 `dotted`는 `dashArray`를 설정한다.

#### 4.5.2 Table border edges (drawTableBorderEdges)

`data.type === 'table'`이고 `borderEdges`가 정의된 경우 `drawTableBorderEdges()`를 호출한다. `borderEdges`는 `TableBorderStore.toSegments()`가 border-collapse 규칙으로 해석한 엣지 집합으로, 인접 셀의 보더 선언에서 중복을 제거한 단일 선분들이다.

```typescript
if (type === 'table') {
  const tablePost = postItem as PrintPostData<TableData>;
  const { borderEdges, tableRowCount, tableColCount } = tablePost;
  if (borderEdges !== undefined && borderEdges.length > 0) {
    drawTableBorderEdges(page, {
      edges: borderEdges,
      rowCount: tableRowCount ?? 0,
      colCount: tableColCount ?? 0,
    });
  }
}
```

`drawTableBorderEdges()`는 `packages/imaging/src/pdf/draw-table-border.ts`에 있으며, 각 엣지를 절대 mm 좌표에서 pt로 변환하여 선분으로 그린다. `lineIndex`와 `rowCount`/`colCount`로 외곽/내부 보더 정렬(EDITING_TABLE.md 9.4 규칙)을 계산한다.

```typescript
export const drawTableBorderEdges = (
  page: PDFPage,
  config: DrawTableBorderEdgesConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();
  const { edges, rowCount, colCount } = config;

  for (const edge of edges) {
    if (edge.width <= 0) continue;

    const color = cmyk(
      edge.color.c / 255, edge.color.m / 255,
      edge.color.y / 255, edge.color.k / 255,
    );

    const isOuterTopOrLeft = edge.lineIndex === 0;
    const isOuterBottom = edge.direction === 'horizontal' && edge.lineIndex === rowCount;
    const isOuterRight = edge.direction === 'vertical' && edge.lineIndex === colCount;
    const isOuterBottomOrRight = isOuterBottom || isOuterRight;

    // pdf-lib drawLine 은 선의 중심축을 start/end 좌표로 사용한다 (두께가 ±width/2 로 양분).
    // 9.4 규칙에 따라 보더 중심을 화면 좌표계에서 계산한 뒤 PDF 좌표로 변환한다.
    //   - 내부: 보더 중심 = 셀 경계 (offset 0)
    //   - 외곽 상단/좌측: 보더가 테이블 안쪽으로만 → 중심 = 경계 + width/2
    //   - 외곽 하단/우측: 보더가 테이블 안쪽으로만 → 중심 = 경계 - width/2
    const centerShiftMm = isOuterTopOrLeft
      ? edge.width / 2
      : isOuterBottomOrRight
        ? -edge.width / 2
        : 0;

    const thicknessPt = edge.width * MM_TO_PT;
    const lengthPt = edge.length * MM_TO_PT;

    const getDash = (): number[] => {
      if (edge.style === 'dashed') return [thicknessPt * 3, thicknessPt * 1.5];
      if (edge.style === 'dotted') return [thicknessPt, thicknessPt];
      return [];
    };

    const start = edge.direction === 'horizontal'
      ? { x: edge.x * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
      : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y * MM_TO_PT) };
    const end = edge.direction === 'horizontal'
      ? { x: (edge.x + edge.length) * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
      : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y + edge.length) * MM_TO_PT };

    const dash = getDash();
    page.drawLine({
      start,
      end,
      thickness: thicknessPt,
      color,
      lineCap: LineCapStyle.Butt,
      ...(dash.length > 0 && { dashArray: dash }),
    });
  }
};
```

box의 `drawBorder`와의 차이점:

- `drawBorder`는 box rect 기준으로 상/하/좌/우 4개 선분을 계산하지만, `drawTableBorderEdges`는 이미 계산된 절대 좌표 엣지들을 그대로 그린다.
- `drawTableBorderEdges`는 `lineIndex`/`rowCount`/`colCount`로 외곽/내부 판정을 수행하고, 외곽 보더가 테이블 안쪽으로만 그려지도록 `centerShiftMm`으로 선 중심을 보정한다.
- 좌표·두께 모두 mm 단위로 `MM_TO_PT`를 사용하며, PDF 좌하단 원점 변환도 동일하다.

#### 4.5.3 Cell 대각선 (drawDiagonals)

`data.type === 'td'`이고 `diagonals`가 정의된 경우 `drawDiagonals()`를 호출한다. 대각선은 셀 내부에 그려지며 보더 공유 대상이 아니다.

```typescript
} else if (type === 'td') {
  const { diagonals } = postItem as PrintPostData<TableCellData>;
  if (diagonals !== undefined && diagonals.length > 0) {
    drawDiagonals(page, { diagonals });
  }
}
```

`drawDiagonals()`는 `packages/imaging/src/pdf/draw-diagonal.ts`에 있으며, 각 대각선을 절대 mm 좌표에서 pt로 변환하여 그린다.

```typescript
export const drawDiagonals = (
  page: PDFPage,
  config: DrawDiagonalsConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  for (const diag of config.diagonals) {
    if (diag.width <= 0) continue;

    const color = cmyk(
      diag.color.c / 255, diag.color.m / 255,
      diag.color.y / 255, diag.color.k / 255,
    );

    const thicknessPt = diag.width * MM_TO_PT;

    page.drawLine({
      start: { x: diag.x1 * MM_TO_PT, y: pdfHeightPt - (diag.y1 * MM_TO_PT) },
      end: { x: diag.x2 * MM_TO_PT, y: pdfHeightPt - (diag.y2 * MM_TO_PT) },
      thickness: thicknessPt,
      color,
      lineCap: LineCapStyle.Butt,
    });
  }
};
```

`direction`이 `'tl-br'`이면 좌상단→우하단, `'tr-bl'`이면 우상단→좌하단 대각선이다. 복수 지정 가능(X 표시)하며, `PrintPostDiagonal`의 `x1/y1/x2/y2`가 이미 방향에 따라 정렬되어 있으므로 `direction` 필드는 참고용이다.

#### 4.5.4 배경색 (drawBackground)

`drawBackground()`는 `packages/imaging/src/pdf/draw-background.ts`에 있으며, Pass 1에서 td와 box의 배경색을 그린다. `drawBorder`와 동일한 좌표 변환 로직을 사용하므로, 동일한 `rect`로 `drawBackground`를 먼저 호출하고 `drawBorder`를 이어 호출하면 테두리 안쪽에 배경이 깔린다.

```typescript
const drawBackground = (page: PDFPage, config: DrawBackgroundConfig): void => {
  const { height: pdfHeightPt } = page.getSize();

  const w = config.rect.width * MM_TO_PT;
  const h = config.rect.height * MM_TO_PT;
  const x = config.rect.x * MM_TO_PT;
  const y = pdfHeightPt - (config.rect.y * MM_TO_PT) - h;

  const color = cmyk(
    config.color.c / 255, config.color.m / 255,
    config.color.y / 255, config.color.k / 255,
  );

  page.drawRectangle({
    x, y, width: w, height: h, color,
    ...(config.opacity !== undefined && { opacity: config.opacity }),
  });
};
```

`opacity`는 pdf-lib `drawRectangle`의 `opacity` 파라미터에 직접 전달되며, pdf-lib가 PDF `ExtGState`의 fill alpha(`ca`) 상수로 처리한다.

### 4.6 최종 저장

모든 요소를 그린 뒤 임시 디렉터리에 저장한다.

```typescript
const outputPath = path.join(outputDir, 'step4-final-lib.pdf');
const pdfBytes = await pdfDoc.save();
fs.writeFileSync(outputPath, pdfBytes);
return { finalPdfPath: outputPath };
```

이 파일은 이후 스토리지 저장과 output 복사에 사용된다.

---

## 5. 이미지 처리 파이프라인

### 5.0 왜 이미지를 PDF로 변환해야 하는가

paper-gen의 이미지 처리는 **2단계 전략**으로 동작한다. 이 구조가 필요한 이유를 이해하는 것이 전체 파이프라인의 핵심이다.

#### 배경: 엔진 렌더링과 인쇄 출력의 품질 불일치

`layout-element` 엔진이 이미지를 계산할 때, 원본 EPS/TIFF 파일을 직접 사용하지 않는다. 대신 `inlineImages()`가 각 이미지의 **작업용 변환본(work variant)** PNG 파일을 base64 data URI로 로드한다. 이 PNG은 미리보기용으로 낮은 해상도로 생성되어 있으며, 엔진의 objectFit 계산과 rgbaData 주입에 사용된다.

그러나 인쇄용 PDF에는 원본 고해상도 파일(EPS/TIFF/PDF, 수십 MB)을 그대로 사용해야 한다. PNG를 PDF에 넣으면 해상도 손실이 발생하고, 특히 EPS의 벡터 데이터를 래스터 PNG로 변환하면 인쇄 품질이 크게 떨어진다.

#### 해결책: snippet PDF 합성

이 문제를 해결하기 위해 **snippet PDF**라는 중간 매개체를 사용한다.

```
원본 이미지 (EPS/TIFF/PDF)
  ↓ convertImageToPdf() — Ghostscript/ImageMagick
소스 PDF (단일 페이지, 원본 품질 유지)
  ↓ imageToPdfSnippet() — pdf-lib로 clip 경로 적용 + 크롭 영역 배치
Snippet PDF (박스 크기 페이지, 클리핑 적용됨)
  ↓ overlayImageOnPdf() — 메인 PDF에 embedPage + drawPage
최종 Press PDF
```

**snippet PDF가 필요한 이유:**

1. **클리핑 경로 보존**: EPS 파일에 포함된 Photoshop 클리핑 패스(8BIM)는 이미지의 투명 영역을 정의한다. pdf-lib의 `drawPage`는 단순히 이미지를 그릴 수만 있고, 복잡한 벡터 클리핑 패스를 직접 적용할 수 없다. snippet PDF 내에서 PostScript/PDF clip 연산자로 클리핑 경로를 먼저 적용한 뒤, 완성된 snippet을 메인 PDF에 합성한다.

2. **objectFit 크롭 재현**: `ImageData`의 `x/y/width/height`(mm)는 엔진의 objectFit 계산에 의해 산출된 표시 영역이다. 원본 이미지 전체를 snippet 페이지(박스 크기)에 그릴 때 `drawPage`의 `width/height`로 크롭 비율을 강제하고, `x/y`로 위치를 조정한다. snippet 페이지 경계에서 자동으로 clip되므로 별도의 크롭 로직이 불필요하다.

3. **다양한 포맷 통합**: EPS, TIFF, JPG, PNG, AI, PDF 등 다양한 원본 포맷을 모두 "단일 페이지 PDF"로 정규화한 뒤 처리하므로, 후속 합성 로직이 포맷별로 분기할 필요가 없다.

4. **벡터 품질 유지**: EPS는 벡터 포맷이므로, Ghostscript `pdfwrite`로 PDF로 변환할 때 벡터 데이터를 그대로 보존한다. 이를 rasterizing 없이 PDF에 합성하므로 인쇄 시 무한 해상도를 유지한다.

#### 전체 Path 처리 흐름

```
1. inlineImages() — DocumentData 순회
   ├── IMAGE/{uid} 또는 AD/{uid} URL 발견
   ├── storage에서 {uid}.work.{version}.png (work variant) 읽기
   ├── image.url = data:image/png;base64,... (엔진 렌더링용)
   ├── image.id = "IMAGE/{uid}" (후속 식별자)
   └── realImages.set("IMAGE/{uid}", { uid, type, storagePath })
       storagePath = image|ad/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{extension}

2. extractPostData() — DocumentEngine에서 printPostData 추출 (mm 단위)
   └── PrintPostData<ImageData>.data.id = "IMAGE/{uid}"

3. renderPdf() — pdf-lib로 PDF 생성
   ├── postItem.data.type === 'image' 분기
   ├── realImages.get(data.id) → RealImageInfo { uid, type, storagePath }
   ├── storage.getPath(storagePath) → 절대 파일 경로
   └── overlayImageOnPdf({ imagePath: 절대경로, rect, image })

4. overlayImageOnPdf() — snippet 합성
   ├── rectXPt/rectWPt 등 = rect mm → pt (MM_TO_PT)
   ├── overlayYpt = pdfHeightPt - rectYPt - rectHPt
   ├── pageWidthMm = rect.width (mm 그대로)
   ├── pageHeightMm = rect.height (mm 그대로)
   ├── imageToPdfSnippet(imagePath, { pageWidthMm, pageHeightMm, imageX, imageY, imageWidth, imageHeight })
   │   ├── getImageMeta(imagePath) → { pixelWidth, pixelHeight, dpi }
   │   ├── convertImageToPdf(imagePath, tempSrcPdf, dpi)
   │   │   ├── EPS/PDF: gs -dEPSCrop -sDEVICE=pdfwrite ... (무손실, 벡터 유지)
   │   │   └── TIFF/JPG: magick -density {dpi} -colorspace CMYK -compress zip ...
   │   ├── extractClipPathAsSvg(imagePath) → SVG 클리핑 경로
   │   │   ├── 1차: magick identify -format "%[8BIM:1999,2998]" (Photoshop 8BIM)
   │   │   ├── 2차: inkscape --export-type=svg (벡터 변환 폴백)
   │   │   └── 3차: extractMaskChannelAsSvg (알파 마스크 채널 → Potrace)
   │   ├── pdfDoc.embedPdf(srcPdfBytes, [0]) → 소스 PDF 페이지 임베드
   │   ├── srcSize = embeddedLayout.size() → 소스 PDF 페이지 크기 (pt)
   │   ├── snippetPage = pdfDoc.addPage([pageWidthPt, pageHeightPt])
   │   ├── 클리핑 경로가 있으면:
   │   │   ├── displayScaleX = imageWidthPt / pixelWidth
   │   │   ├── displayScaleY = imageHeightPt / pixelHeight
   │   │   ├── transX(x) = x * displayScaleX + imageXPt
   │   │   ├── transY(y) = pageHeightPt - imageYPt - (y * displayScaleY)
   │   │   ├── transformSvgPathToPdfOps(dValue, transX, transY) → PDFOperator[]
   │   │   └── page.pushOperators(...pathOps, clip(), endPath())
   │   ├── page.drawPage(embeddedLayout, {
   │   │     x: imageXPt,
   │   │     y: pageHeightPt - imageYPt - imageHeightPt,
   │   │     width: imageWidthPt,
   │   │     height: imageHeightPt,
   │   │   })
   │   └── return snippet PDF 경로
   ├── snippetDoc = PDFDocument.load(snippetBuffer)
   ├── embeddedPage = mainPdfDoc.embedPages(snippetDoc.getPages())[0]
   └── page.drawPage(embeddedPage, { x: rectXPt, y: overlayYpt, width: rectWPt, height: rectHPt })
```

#### 좌표계 변환 정리

| 단계                | 단위     | 원점     | 비고                                            |
| ------------------- | -------- | -------- | ----------------------------------------------- |
| `PrintPostDataRect` | mm       | 좌상단   | DocumentEngine이 계산한 문서 기준 절대 좌표     |
| `overlayImageOnPdf` rect → pt | pt | — | `mm * 72/25.4` (MM_TO_PT) |
| `overlayImageOnPdf` snippet 페이지 | mm | — | rect mm 값 그대로 |
| `ImageData.x/y/w/h` | mm       | 좌상단   | 엔진이 objectFit 계산으로 산출 (박스 내부 상대 좌표) |
| snippet 내부 이미지 배치 | pt | 좌하단 | mm → pt 변환: `mm * 72/25.4` (MM_TO_PT) |
| snippet → 메인 PDF 합성 | pt | 좌하단 | rect mm → pt: `mm * 72/25.4` (MM_TO_PT) |
| 클리핑 경로 (SVG)   | px (원본 이미지 픽셀) | 좌상단 | displayScale로 pt 변환 후 snippet 내 배치 |

### 5.1 개요

`imageToPdfSnippet(inputPath, input)`은 다음을 수행한다.

1. `getImageMeta()`로 이미지의 픽셀 크기와 DPI를 조회한다.
2. `convertImageToPdf()`로 벡터/래스터 이미지를 단일 페이지 PDF로 변환한다.
3. 클리핑 경로나 알파 마스크를 추출한다.
4. `pdf-lib`로 snippet PDF를 만들고, 추출된 클립 경로를 적용한 뒤 이미지를 배치한다.

```typescript
export const imageToPdfSnippet = async (inputPath: string, input: SnippetInput): Promise<string> => {
  const uniqueId = randomUUID();
  const tempDir = getTempDir();
  const finalPdfPath = join(tempDir, `snippet_${uniqueId}.pdf`);
  const tempSrcPdf = join(tempDir, `temp_src_${uniqueId}.pdf`);
  let svgPathFile: string | null = null;

  const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);
  await convertImageToPdf(inputPath, tempSrcPdf, dpi);

  svgPathFile = await extractClipPathAsSvg(inputPath);
  if (!svgPathFile) {
    svgPathFile = await extractMaskChannelAsSvg(inputPath);
  }
  const dValue = svgPathFile ? await extractSvgPathData(svgPathFile) : null;

  // ... PDF snippet 생성
};
```

### 5.2 이미지 메타데이터 조회

`packages/imaging/src/image/image-meta.ts`의 `getImageMeta()`는 ImageMagick `identify`를 사용한다.

```typescript
const { stdout } = await execAsync(
  `magick identify -format "%w|%h|%x" "${inputPath}[0]"`,
);
const [wStr, hStr, dpiStr] = stdout.trim().split('|');
```

`[0]`은 첫 번째 프레임만 읽도록 한다. TIFF나 PDF처럼 여러 페이지를 가진 포맷에서도 첫 프레임 기준으로 처리한다. DPI가 cm 단위면 `× 2.54`로 변환하고, 0 이하면 72로 폴백한다.

### 5.3 이미지 → PDF 변환

`packages/imaging/src/image/image-to-pdf.ts`의 `convertImageToPdf()`는 확장자에 따라 두 가지 방식으로 변환한다.

#### 5.3.1 EPS/PDF 벡터 입력

Ghostscript를 사용해 EPS/PDF를 단일 페이지 PDF로 변환한다. `-dEPSCrop`을 사용해 EPS의 BoundingBox를 사용하고, `-r` 플래그는 사용하지 않는다. 해상도는 소스의 내재 해상도를 그대로 사용한다.

```bash
gs \
  -dEPSCrop \
  -sDEVICE=pdfwrite \
  -dNOPAUSE -dBATCH \
  -dPDFSETTINGS=/prepress \
  -dDownsampleColorImages=false \
  -dDownsampleGrayImages=false \
  -dDownsampleMonoImages=false \
  -dAutoFilterColorImages=false \
  -dAutoFilterGrayImages=false \
  -dColorImageFilter=/FlateEncode \
  -dGrayImageFilter=/FlateEncode \
  -sOutputFile="{output}" \
  "{input}"
```

옵션 설명.

- `-dPDFSETTINGS=/prepress` — 고품질 인쇄 설정
- `-dDownsample*Images=false` — 다운샘플링 금지
- `-dAutoFilter*Images=false` — 자동 필터 선택 금지
- `-dColorImageFilter=/FlateEncode`, `-dGrayImageFilter=/FlateEncode` — 무손실 FlateEncode 강제

이 명령어는 EPS/PDF 입력을 벡터 상태 그대로 또는 고해상도 래스터 상태로 PDF로 변환하며, 색상 정보를 최대한 보존한다.

#### 5.3.2 래스터 입력(TIFF/JPG/PNG)

ImageMagick `magick`으로 PDF로 변환한다.

```bash
magick \
  -density {originalDpi} \
  "{input}[0]" \
  -colorspace CMYK \
  -compress zip \
  -define pdf:use-trimbox=true \
  "{output}"
```

`-colorspace CMYK`로 색상공간을 강제하고, `-compress zip`으로 무손실 ZIP 압축을 적용한다.

### 5.4 클리핑 경로/마스크 추출

`packages/imaging/src/eps/extract-clip-mask.ts`는 세 가지 전략으로 클리핑 정보를 추출한다.

#### 5.4.1 Photoshop 8BIM 클리핑 경로

ImageMagick의 `identify`를 이용해 `%[8BIM:1999,2998]` 메타데이터를 SVG로 내볂는다.

```bash
magick identify -quiet -format "%[8BIM:1999,2998]" "{source}" > "{dest.svg}"
```

#### 5.4.2 Inkscape 벡터 변환 폴백

8BIM 경로가 없고, 입력이 `.eps`, `.ai`, `.pdf`, `.svg` 중 하나일 때 Inkscape로 SVG를 내볂는다.

```bash
inkscape "{source}" --export-type=svg --export-plain-svg --export-filename="{dest.svg}"
```

보낸 SVG에 `<path>`, `<polygon>`, `<polyline>`이 없으면 래스터 래퍼로 간주하고 폐기한다. 성공하면 `fill`, `stroke`, `style` 속성을 제거해 퓨어 마스크로 만든다.

#### 5.4.3 마스크 채널 폴백

8BIM과 Inkscape 모두 실패하면 추가 채널이 있는지 확인한다.

```typescript
const splitCommand = `magick "${sourceFilePath}[0]" -separate "${path.join(tempDir, 'ch_%d.pbm')}"`;
```

채널 수가 표준 채널 수보다 많으면(CMYK는 4개, RGB는 3개, Grayscale은 1개) 마지막 채널을 마스크로 간주한다. 이 채널을 threshold + negate 후 Potrace로 SVG로 변환한다.

```bash
magick "{lastChannel}" -threshold 50% -negate "{processed.pbm}"
potrace "{processed.pbm}" -s -o "{mask.svg}"
```

### 5.5 SVG 경로 → PDF 클립 연산자

추출된 SVG 경로의 `d` 속성을 pdf-lib `PDFOperator[]`로 변환한다.

```typescript
const pathOps = transformSvgPathToPdfOps(dValue, transX, transY);
if (pathOps.length > 0) {
  page.pushOperators(...pathOps);
  page.pushOperators(clip(), endPath());
}
```

`packages/imaging/src/pdf/svg-to-pdf-ops.ts`의 `transformSvgPathToPdfOps()`는 `svg-path-parser`로 파싱 후 `makeAbsolute()`로 절대 좌표로 변환한다. 그리고 각 명령어를 다음과 같이 매핑한다.

- `M` → `moveTo`
- `L` → `lineTo`
- `C` → cubic bezier `AppendBezierCurve`
- `Q` → cubic bezier로 변환(`Q`는 2차 베지에이고 PDF는 3차만 지원하므로 제어점을 재계산)
- `Z` → `closePath`

좌표 변환 함수.

```typescript
const displayScaleX = imageWidthPt / pixelWidth;
const displayScaleY = imageHeightPt / pixelHeight;
const transX = (x: number): number => x * displayScaleX + imageXPt;
const transY = (y: number): number => pageHeightPt - imageYPt - (y * displayScaleY);
```

`transY`는 SVG 좌상단 기준을 PDF 좌하단 기준으로 뒤집는다. `displayScaleX/Y`는 원본 이미지 픽셀 좌표를 snippet 내 표시 좌표(pt)로 변환하는 배율이다.

### 5.6 Snippet PDF 완성

snippet PDF의 페이지 크기는 박스 크기(mm → pt)와 같다. 클립 경로를 먼저 설정하고, 변환된 소스 PDF 페이지를 `drawPage()`로 그린다.

```typescript
const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

page.pushOperators(pushGraphicsState());

if (dValue) {
  // ... clip operators ...
  page.pushOperators(clip(), endPath());
}

page.drawPage(embeddedLayout, {
  x: imageXPt,
  y: pageHeightPt - imageYPt - imageHeightPt,
  width: imageWidthPt,
  height: imageHeightPt,
});

page.pushOperators(popGraphicsState());
```

`imageXPt`와 `imageYPt`는 `ImageData.x`/`ImageData.y`(mm)를 pt로 변환한 값이다. `drawPage`의 `y` 인자는 PDF 좌하단 기준이므로, 상단 기준 `imageYPt`를 하단 기준으로 바꿔준다.

### 5.7 메인 PDF에 합성

snippet PDF 페이지는 `overlayImageOnPdf()`에서 메인 PDF에 `embedPages()` 후 `drawPage()`로 덮어쓴다. 이 방식은 이미지를 "이미지 영역 박스" 크기에 맞춰 배치하면서, 원본 이미지의 클리핑/마스크를 그대로 유지할 수 있게 한다.

---

## 6. 스토리지 경로 규칙

### 6.1 press-pdf 저장

완성된 press PDF는 다음 경로에 저장된다.

```
press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf
```

`pubDate`를 기준으로 연/월/일로 분할한다.

```typescript
const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
await storage.writeRaw(pressPdfPath, pdfBuffer);
```

### 6.2 output 복사

`OutputInfo.enablePressPdf === true`이고 `pressPdfTarget.type === 'LOCAL'`이면, 같은 PDF를 output 경로에 복사한다.

```typescript
if (target.output?.enablePressPdf === true) {
  const parsed = parseOutputTarget(target.output.pressPdfTarget);
  if (parsed !== null && parsed.type === 'LOCAL') {
    const filename = `${buildFilename(target, parsed.filename)}.pdf`;
    const outputPath = join(buildStorageDir('output', target.companyUid), 'press', filename);
    await storage.writeRaw(outputPath, pdfBuffer);
  } else if (parsed !== null && parsed.type === 'FTP') {
    logger.log('FTP target not yet implemented, skipping', { uid: target.uid });
  }
}
```

output 경로는 다음과 같다.

```
output/{companyUid}/press/{filename}.pdf
```

`filename`은 `buildFilename()`으로 템플릿에서 치환된 값이다. 치환 규칙은 다음과 같다.

| 템플릿 | 값 |
| --- | --- |
| `%YYYY` | pubDate 연도 4자리 |
| `%MM` | pubDate 월 2자리 |
| `%DD` | pubDate 일 2자리 |
| `%M` | mediaId 2자리 |
| `%P` | page 2자리 |
| `%A` | adRegionCode 또는 `__` |
| `%R` | regionCode |
| `%E` | editionId 2자리 |
| `%S` | sectionCode |

예를 들어 템플릿이 `%YYYY%MM%DD_%E_%S_%P`이고 target이 `pubDate=20250801`, `editionId=1`, `sectionCode=A`, `page=3`이면 파일명은 `20250801_01_A_03.pdf`가 된다.

---

## 7. 설정 (환경 변수, ICC 프로필)

### 7.1 환경 변수

`apps/pdf-gen/.env.example`에 정의된 변수는 다음과 같다.

```env
DATABASE_URL="postgresql://user:password@localhost:5432/paper-gen"
STORAGE_BASE_DIR="/path/to/storage"
PAPER_GEN_TEMP_DIR=""
```

- `DATABASE_URL` — Prisma/PostgreSQL 연결 문자열
- `STORAGE_BASE_DIR` — 스토리지 루트 경로. 미설정 시 `apps/pdf-gen/../../../../storage`가 기본값이다.
- `PAPER_GEN_TEMP_DIR` — 임시 작업 디렉터리. `@paper-gen/core`의 `getTempDir()`이 사용한다.

`apps/pdf-gen/src/lib/storage.ts`에서는 `process.env.STORAGE_BASE_DIR`를 읽는다.

```typescript
const DEFAULT_BASE_DIR = new URL('../../../../storage', import.meta.url).pathname;
export const storage = new LocalStorageProvider(
  process.env.STORAGE_BASE_DIR || DEFAULT_BASE_DIR,
);
```

### 7.2 ICC 프로필

`apps/pdf-gen/icc/` 디렉터리에 다음 ICC 프로필이 있다.

- `WAN-IFRAnewspaper26v5.icc`
- `WAN-IFRAnewspaper26v5_gr.icc`

현재 `press` 브랜치의 PDF 생성 코드(`render-pdf.ts`)는 ICC 프로필을 직접 태깅하지 않는다. `tiff` 브랜치에서 `Ghostscript tiffsep` 단계에서 `-sDefaultCMYKProfile`과 `-sOutputICCProfile`로 이 프로필을 사용한다. press PDF 단계에서는 `pdf-lib`가 내부 CMYK 색상 값(`cmyk()`)을 그대로 쓰고, 이미지는 `convertImageToPdf()`에서 CMYK로 변환되어 ICC 정보를 가지고 들어오는 경우가 많다.

향후 press PDF에 ICC Output Intent를 추가해야 한다면 `pdf-lib`의 `PDFOutputIntent`나 `PDFContext`를 통해 `/OutputIntents` 딕셔너리에 ICC 프로필을 등록해야 한다.

### 7.3 외부 의존성

`press` 브랜치는 다음 시스템 도구에 의존한다.

- **Node.js + pnpm** — CLI 실행 환경
- **PostgreSQL** — `PrintControl`, `OutputInfo`, `Image`, `Ad`, `FontInfo`, `ColorInfo` 등 저장
- **Ghostscript (`gs`)** — EPS/PDF → PDF 변환, 추후 TIFF 판별
- **ImageMagick (`magick`)** — 래스터 이미지 → PDF 변환, 메타데이터 조회, 채널 분리
- **Inkscape** — 벡터 클리핑 경로 추출 폴백
- **Potrace** — 마스크 채널 → SVG 변환

---

## 8. 오류 처리 전략

### 8.1 상위 루프

`runPress()`는 각 작업을 `try/catch`로 감싸고, 실패 시 `updateStatusWithError()`를 호출한 뒤 루프를 계속한다.

```typescript
try {
  await generatePressPdf(target);
} catch (error) {
  logger.error('Press PDF generation failed', { uid: target.uid, error });
  await updateStatusWithError(target.uid, target.version);
}
```

따라서 한 건의 실패가 전체 큐 처리를 멈추지 않는다.

### 8.2 상태 갱신 실패

`updateStatusWithError()`는 `version` 조건 없이 `ERROR`로 상태를 변경하지만, 이 자체도 실패할 수 있다.

```typescript
export const updateStatusWithError = async (uid: string, version: number): Promise<void> => {
  try {
    await prisma.printControl.update({
      where: { uid, version },
      data: { status: 'ERROR' },
    });
  } catch (err) {
    logger.error('Failed to set ERROR status', { uid, error: err });
  }
};
```

이 함수는 내부적으로 실패해도 예외를 다시 던지지 않는다. 상태 갱신 실패는 로그로 남지만 큐 처리는 계속된다.

### 8.3 리소스 로드 실패

`loadFonts()`와 `inlineImages()`는 개별 파일 로드 실패를 `warn` 로그로 남기고 해당 항목만 건너뛴다. 예를 들어 폰트 하나가 없어도 나머지 폰트는 계속 로드되고, 이미지 하나가 없어도 다른 이미지는 처리된다. 다만 텍스트 렌더링에 필요한 폰트가 모두 누띻되면 `resolveFont()`에서 `No fonts embedded in PDF document` 오류가 발생한다.

### 8.4 이미지 처리 실패

`overlayImageOnPdf()`는 내부에서 `imageToPdfSnippet()`을 호출하고, 모든 예외를 `catch` 후 `throw`로 다시 전파한다. 상위 `renderPdf()`에서는 `await overlayImageOnPdf(...)`를 `try`로 감싸지 않기 때문에, 이미지 처리 중 오류가 발생하면 전체 PDF 생성이 중단된다. 현재 구현에서는 이미지 하나가 실패하면 해당 PDF 생성 작업 전체를 실패 처리한다.

### 8.5 글자 그리기 실패

`drawParagraphChars()`에는 글자 단위 예외 처리가 없다. `resolveFont()`가 매칭 폰트를 찾지 못하면 `No fonts embedded in PDF document` 오류가 던져지고, 이는 상위 `generatePressPdf()`까지 전파되어 해당 작업 전체가 ERROR 상태로 처리된다. 따라서 지면 JSON이 참조하는 폰트명이 DB에 등록된 폰트와 일치하는지가 사전에 보장되어야 한다.

### 8.6 클리핑 경로 추출 실패

`imageToPdfSnippet()`에서 클리핑 경로나 마스크 추출이 실패하면 `dValue`가 `null`이 되고, 이미지는 클리핑 없이 전체 영역을 그린다. 이는 오류가 아닌 폴백으로 처리된다.

### 8.7 임시 파일 정리

`imageToPdfSnippet()`은 `finally` 블록에서 `tempSrcPdf`와 `svgPathFile`을 삭제한다. `overlayImageOnPdf()`도 `finally`에서 snippet PDF를 삭제한다. 그러나 `getTempDir()` 아래에 snippet 파일이 생성되는 동안 예외가 발생하면 일부 임시 파일이 남을 수 있다.

---

## 9. 구현 시 주의사항

### 9.1 좌표계 정리

press PDF 파이프라인은 두 개의 좌표계를 오가며 작동한다.

| 좌표계 | 단위 | 원점 | 사용처 |
| --- | --- | --- | --- |
| 레이아웃/엔진 | mm | 좌상단 | `printPostData.rect`, `printPostDataChar.rect`, `ImageData.x/y/width/height` |
| PDF | pt | 좌하단 | `pdf-lib` drawText/drawPage/drawLine |

변환 공식.

- `pt = mm * 72 / 25.4` (MM_TO_PT)
- PDF Y 변환: `yPt = pageHeightPt - (yMm * MM_TO_PT) - heightPt`

### 9.2 엔진 모드와 리소스 주입

`layout-element`는 Node.js 호환 엔진 구현체(`FontLoaderEngineImpl`, `ColorRegistryEngineImpl`)를 제공하며, pdf-gen은 이를 사용한다.

- 엔진 구현체는 `fetch()`로 리소스를 가져오지 않는다. `init()`에 데이터(폰트 base64, CMYKColorSet)를 직접 주입해야 한다.
- 이미지는 base64 data URI로 치환되어 들어오며, Node.js에서 RGBA 디코딩을 위해 `prepareImageDecoder()`(pngjs 로드)를 `layout()` 전에 호출해야 한다.
- 편집 기능(`editableLayout`, `editableText`)은 엔진 계층에 존재하지 않으므로 관련 처리가 없다.
- `DocumentEngine`은 `create()` → `childrenData` 주입 → `layout()` 순서로 구동하며, 이후 `printPostData` getter로 결과를 읽는다. 데이터가 변경되었으면 getter가 `createDirtyError`를 던진다.

### 9.3 폰트 매핑 한계

`ParagraphEngine`의 `printPostData` 생성(`buildParagraphPrintPostData()`)에서 `FontLoader.getFontFamily()`를 호출할 때, 이 함수는 요청한 이름의 등록된 폰트 family를 반환하되, 찾지 못하면 첫 번째 폰트로 폴백한다. 따라서 문단에서 참조한 폰트명이 DB에 등록된 폰트명과 다르면 의도치 않은 폰트가 선택될 수 있다. `render-pdf.ts`의 `resolveFont()` 역시 `family|weight` 정확 매칭 → family 접두사 매칭 → 첫 번째 폰트 순으로 폴백하기 때문에, 폰트명 불일치는 최종적으로 첫 번째 임베딩 폰트로 수렴한다. 폰트명 일관성은 DB의 `FontInfo.name`과 지면 JSON의 `textStyle.fontFamily`가 같은 값을 쓰도록 유지하는 것으로 보장한다.

### 9.4 이미지 ID 의존

`printPostData`의 이미지 `url`은 `data:image/png;base64,...`로 치환되어 원본 `IMAGE/{uid}` 또는 `AD/{uid}` 식별자가 유지되지 않는다. 이를 위해 `inlineImages()`에서 `image.id = originalUrl`로 설정한다. PDF 생성 단계에서는 `data.id`를 키로 `realImages` 맵을 조회해 원본 파일 경로를 얻는다. 만약 `data.id`가 누락되면 이미지를 합성할 수 없다.

---

## 10. 참고 자료

이 문서는 다음 소스 파일을 참고해 작성했다.

### 핵심 소스

- `apps/pdf-gen/src/press/press.ts` — 메인 파이프라인
- `apps/pdf-gen/src/press/extract-post-data.ts` — DocumentEngine printPostData 추출 (Node.js)
- `apps/pdf-gen/src/press/render-pdf.ts` — pdf-lib PDF 생성 (2-pass 처리)
- `apps/pdf-gen/src/lib/inline-images.ts` — 이미지 인라인 + 실제 경로 수집
- `apps/pdf-gen/src/lib/image-to-pdf-snippet.ts` — 이미지 → PDF snippet
- `apps/pdf-gen/src/lib/overlay-image.ts` — snippet 합성
- `apps/pdf-gen/src/lib/output-target.ts` — 출력 대상/파일명/상태 갱신
- `apps/pdf-gen/src/lib/print-control.ts` — PrintControl DB 조회
- `packages/layout-element/src/types/print/post-data.type.ts` — 타입 정의 (PrintPostData, PrintPostBorderEdge, PrintPostDiagonal)
- `packages/layout-element/src/engine/{document,box,paragraph,image,table}-engine.ts` — `printPostData` getter / `buildPrintPostData()`
- `packages/layout-element/src/engine/border-store.ts` — 테이블 보더 엣지 해석 (`TableBorderStore.toSegments()`)
- `packages/layout-element/src/engine/{font-loader-engine,color-registry-engine,image-decoder}.ts` — Node.js 리소스 엔진
- `packages/imaging/src/image/image-to-pdf.ts` — Ghostscript/ImageMagick 변환
- `packages/imaging/src/pdf/draw-border.ts` — box 테두리 그리기
- `packages/imaging/src/pdf/draw-background.ts` — 배경색 그리기
- `packages/imaging/src/pdf/draw-table-border.ts` — table border edges 그리기
- `packages/imaging/src/pdf/draw-diagonal.ts` — 셀 대각선 그리기
- `packages/imaging/src/eps/extract-clip-mask.ts` — 클리핑/마스크 추출

---

## 11. 요약

`paper-gen`의 press PDF 생성은 "엔진에서 레이아웃을 계산해 좌표를 추출하고, pdf-lib로 다시 그린다"는 2단계 접근이다.

1. **DocumentEngine (layout-element, Node.js)**은 레이아웃 트리를 계산하고, 글자/이미지/박스/테이블의 mm 좌표, 폰트, 장평, CMYK 색상, border edges, 대각선을 `printPostData`로 반환한다.
2. **pdf-lib + @paper-gen/imaging**은 `printPostData`를 바탕으로 2-pass로 페이지를 만든다. Pass 1에서 td/box 배경색을 그리고, Pass 2에서 table border edges, td 대각선, box 테두리, 글자, 이미지를 그린다.
3. **Ghostscript/ImageMagick/Inkscape/Potrace**는 이미지를 PDF로 변환하고, 클리핑 경로와 마스크를 추출해 투명도와 자르기를 유지한다.
4. **스토리지 + output 복사**로 결과물을 저장하고, `PrintControl` 상태를 다음 단계로 전이한다.

이 구조의 핵심 장점은 레이아웃 엔진의 복잡한 텍스트 래핑과 장평 계산을 그대로 활용하면서도, 최종 출력물은 인쇄소에 맞는 CMYK PDF를 만들 수 있다는 점이다. 순수 Node.js에서 동작하므로 실행 환경이 가볍다. 단점은 외부 이미징 도구에 의존하며, 좌표 변환과 클리핑 경로 처리에서 정밀한 조정이 필요하다는 것이다.