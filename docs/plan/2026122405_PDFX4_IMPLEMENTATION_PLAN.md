# 2026122405 — PDF/X-4 (ISO 15930-7:2010) 출력 지원 구현 계획

> **상태 (2026-12-24):** 설계 확정(검토 반영), 구현 전. 이 문서는 설계·구현 지침이며 코드 변경을 포함하지 않는다.
> **설계 검토 (2026-12-24):** 계획 검토(Momus) 통과 — 인용한 파일·줄 번호가 코드와 일치하고 각 단계에 테스트가 있다. 검토 뒤 자체 점검에서 확인·보강한 내용은 §8.3에 적는다.
> **범위:** `@publix/pdf-renderer` 코어에 PDF/X-4 모드를 추가하고, EPS/PDF·TIFF 등 이미지 경로를 PDF/X-4에 맞게 정규화하며, CTS·DTP 양쪽에서 출력 단위로 PDF/X-4를 선택할 수 있게 한다. `layout-element`·TIFF 분판 파이프라인·PDF/X-1a 출력은 변경하지 않는다.
> **승인 대기(§9):** ① CTS `OutputInfo` Prisma 컬럼 2개 추가(migration) ② 저장소에 새 ICC 바이너리 추가 여부 ③ DTP pdf-gen 운영 빌드(`vite build`) ④ 첫 실전 납품 전 외부 preflight 수동 검증 ⑤ 저장소에 이미 포함된 WAN-IFRA 프로파일의 번들 라이선스 검토 ⑥ A7 테스트용 폰트 확보 방법.
> **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 정직한 구현 · 근본적 구현 · 단일소스. 스펙은 `docs/pdf-spec/ISO 15930-7-2010.pdf` 본문을 기준으로 하며, 문서에는 조항 번호와 요지만 적는다(저작권 텍스트 복제 금지).

---

## 1. 배경 — 현재 상태

### 1.1 현재 PDF 생성 방식

- 실제 PDF 작성은 `apps/*`가 아니라 `@publix/pdf-renderer`가 수행한다. 두 앱은 `generateDocumentPdf`·`generateBookPdf`에 위임한다.
- `packages/pdf-renderer/src/document-pdf/render-pdf.ts`가 pdf-lib 1.17.1로 면 단위로 그린다. 50면(기본값)마다 `pdfDoc.save({ useObjectStreams: false })`로 청크를 저장하고(`render-pdf.ts:888-893`), 마지막에 `mergePdfs`가 순수 Node xref 결합을 한다(`merge-pdfs.ts:319-427`).
- 병합기는 새 카탈로그를 직접 쓴다(`merge-pdfs.ts:396`): `<< /Type /Catalog /Pages 2 0 R >>`. 트레일러는 `/Size`와 `/Root`만 쓴다(`merge-pdfs.ts:413-416`).
- 청크가 하나뿐이면 병합 없이 파일을 그대로 쓴다(`render-pdf.ts:1014-1016`). 링크·목차가 있으면 병합 파일을 통째로 메모리에 올려 pdf-lib으로 다시 저장한다(`render-pdf.ts:1025-1036`).
- 색은 전부 DeviceCMYK(`k`/`K`)이고 투명도는 ExtGState `/ca`·`/CA` 상수 알파만 쓴다(`packages/imaging/src/pdf/opacity-gs.ts`).

### 1.2 현재 산출물의 PDF/X-4 미충족 항목

| # | 미충족 항목 | 규격 조항 | 코드 근거 |
|---|---|---|---|
| D1 | OutputIntent 없음 | 6.4.2.1 | `render-pdf.ts`·`merge-pdfs.ts` 어디에도 `/OutputIntents`를 쓰지 않는다 |
| D2 | XMP 메타데이터 없음, 카탈로그 `/Metadata` 없음 | 6.10.1, 6.11 | 동일 |
| D3 | trailer `/ID` 없음 | 6.10.4 | pdf-lib은 `trailerInfo.ID`가 있을 때만 쓴다(`node_modules/.pnpm/pdf-lib@1.17.1/.../cjs/core/writers/PDFWriter.js:93-97`), 생성 경로에서는 만들지 않는다 |
| D4 | `/Trapped` 없음 | 6.9 | Info·XMP 모두 없음 |
| D5 | bleed 0이고 재단선·도련선 미사용이면 TrimBox를 설정하지 않음 | 6.12 | `render-pdf.ts:920-933`의 `if (hasBleed \|\| hasPrintMarks)` |
| D6 | 링크 주석이 인쇄 영역 안에 있고 Action을 포함 | 6.17, 6.18 | `applyPdfLinkAnnotations`(`render-pdf.ts:823-861`)가 `/Subtype /Link`와 `/A << /S /GoTo >>`를 만든다 |
| D7 | EPS/PDF 이미지가 DeviceRGB·미임베드 폰트·하프톤을 가져올 수 있음 | 6.4.3.2, 6.5.1, 6.13 | `packages/imaging/src/image/image-to-pdf.ts:31-49`의 Ghostscript 호출에 색 변환·폰트·하프톤 제어 플래그가 없다 |
| D8 | 래스터 이미지에 ICC가 그대로 삽입됨 | 6.4.3.3 | ImageMagick이 입력 ICC를 PDF에 넣는다(실측: 1.7MB, `/ICCBased`). OutputIntent와 동일한 4색 ICC는 금지된다 |
| D9 | 폰트에 없는 글자가 `.notdef`(CID 0)로 기록될 수 있음 | 6.5.2 | `CustomFontEmbedder.js:51-58`이 글리프 ID를 그대로 CID로 쓴다. 차단 장치가 없다 |
| D10 | 한글 폰트명 등 Name 객체 인코딩 미검증 | 6.6 | pdf-lib `PDFName`은 비정규 문자를 코드 단위로 `#XX` 처리한다. BaseFont가 PostScript 이름이 아니면 위험 |

이미 충족된 항목: PDF 헤더 버전(조항 5: 헤더는 준수 식별에 쓰지 않음), 폰트 서브셋 임베드, TrimBox+BleedBox 관계(bleed 또는 마크 있을 때), 투명도(6.20 허용), Flate 필터(6.8), 암호화 없음(6.15), Action 없음(6.18, 링크 주석 제외).

### 1.3 이미지(EPS·TIFF) 경로 현황

```
inlineImages → extractPostData → renderPdf.drawImageItems(render-pdf.ts:436-482)
  → overlayImageOnPdf → imageToPdfSnippet
      → convertImageToPdf            (.eps/.pdf → Ghostscript, 그 외 → ImageMagick)
      → extractClipPathAsSvg         (8BIM → Inkscape 폴백) / extractMaskChannelAsSvg
      → extractSvgPathDataEx → transformSvgPathToPdfOps → clip()+endPath() ("W n")
      → embedPdf(원본 PDF) → 스니펫 페이지 → save
  → embedPages(스니펫) → 대상 면에 drawPage
```

- 클리핑 패스는 벡터 `W n`이다(SMask가 아니다). 프레임 잘림은 스니펫 Form XObject의 `BBox`에 의존한다.
- 최종 PDF의 이미지 하나는 `면 → Form(스니펫) → Form(원본 페이지) → Image XObject` 구조다. `embedPdf`가 원본 객체를 그대로 복사하므로 Ghostscript·ImageMagick 산출물의 색공간·필터·폰트가 변경 없이 들어간다.
- EPS의 특별색은 Ghostscript 기본값에서 `/Separation`으로 보존된다(실측, §5.8).
- 이미지 경로에는 바이너리 픽스처가 없다. 기존 테스트는 1×1 PNG base64와 런타임 SVG만 쓴다.

### 1.4 실행 환경 전제(실측)

| 항목 | 값 |
|---|---|
| Ghostscript | 10.08.1 |
| ImageMagick | 7.1.2-38(`magick`) |
| pdf-lib | 1.17.1(`@pdf-lib/fontkit` 포함) |
| 로컬 검증 도구 | `qpdf`·`verapdf`·`mutool` 없음. `pdftotext` 있음 |
| 저장소 ICC | `apps/cts/pdf-gen/icc/WAN-IFRAnewspaper26v5.icc` — 헤더 실측: 장치 클래스 `prtr`, 색공간 `CMYK`, 버전 2.1. `WAN-IFRAnewspaper26v5_gr.icc`는 `prtr`/GRAY이다 |
| 패키지 해석 | 두 앱 모두 `@publix/pdf-renderer`를 TS 소스로 소비한다(`main: ./src/index.ts`, `dist` 없음). DTP 운영 빌드는 `vite build`가 소스를 번들한다 |

---

## 2. 목표

### 2.1 목표

한국 인쇄소에 보낼 수 있는 **PDF/X-4(ISO 15930-7:2010)** 파일을 CTS press PDF와 DTP BOOK/DOCUMENT PDF에서 만든다. 투명도는 살린 채로 유지한다.

완료 조건:

1. PDF/X-4 모드로 만든 모든 파일이 이 문서가 정의한 자체 검증기(`validatePdfx4`)를 통과한다.
2. PDF/X-4 모드를 끄면 기존 산출물과 바이트 단위로 동일하다. 기존 테스트는 수정 없이 통과한다.
3. EPS/PDF/TIFF의 클리핑 패스 동작이 PDF/X-4 모드에서도 보존된다.
4. CTS와 DTP에서 출력 설정 단위로 PDF/X-4와 OutputIntent를 선택할 수 있다.
5. 각 구현 단계가 실패해야 할 잘못된 구현을 잡아내는 테스트를 갖는다.

### 2.2 목표가 아닌 것(v1 범위 밖)

- PDF/X-1a 출력 모드, 투명도 평탄화(flattening), PDF/X-4p
- 래스터 이미지의 색관리 변환(입력 프로파일 → OutputIntent 프로파일). v1은 현재와 같은 변환 방식을 유지한다
- 여러 이미지에 중복 삽입된 ICC의 중복 제거
- DTP OutputPreset 수준의 PDF/X-4 기본값
- DTP 화면 UI의 PDF/X-4 선택

---

## 3. 설계

### 3.1 전체 흐름

```
renderPdf(options)
  ├─ 청크 그리기 (X-4 모드: TrimBox 항상 설정, 링크 주석 생략, 글리프 검사)
  ├─ 이미지 합성   (X-4 모드: 정규화 플래그 + 스니펫 린트)
  ├─ 병합 / 재저장 (기존 경로 그대로)
  └─ [X-4 모드만] stampPdfx4  → validatePdfx4  → 최종 파일
```

PDF/X-4 모드는 `renderPdf`의 `pdfx` 옵션이 있을 때만 켜진다. 스탬프는 최종 파일이 만들어진 뒤 한 번 실행된다.

### 3.2 설계 결정

**AD-1 스탬프는 최종 파일의 스트리밍 재기록이다.**
- 카탈로그·OutputIntent·XMP·Info·`/ID`는 문서 수준 항목이다. 청크마다 넣으면 병합 때 버려진다(병합기가 청크 카탈로그를 폐기). 따라서 병합과 pdf-lib 재저장이 끝난 뒤에 넣는다.
- pdf-lib로 전체 문서를 메모리에 올리지 않는다. 기존 파이프라인의 메모리 계약(한 번에 청크 하나)을 지키기 위해, 입력 파일을 구간별로 스트리밍 복사하면서 카탈로그 객체만 교체하고 새 객체 4개를 끝에 추가한다.
- 스탬프는 X-4 식별 정보를 추가하는 전용 단계다. 병합·재저장·스탬프가 서로를 덮어쓰지 않는다.

**AD-2 헤더는 `%PDF-1.6`으로 쓴다.**
- 조항 5는 헤더 버전을 준수 식별에 쓰지 않는다고 정한다. 그러나 이 규격의 범위는 PDF 1.6이고, OpenPDF·Ghostscript의 PDF/X-4 출력도 1.6을 쓴다. 운영 검증기가 1.7을 받아들이는지는 확인되지 않았으므로 1.6을 쓴다.
- 카탈로그에 `/Version` 키는 추가하지 않는다.

**AD-3 기존 Info 사전은 버리고 새로 쓴다.**
- Info가 있으면 XMP의 대응 항목과 값이 동일해야 한다(6.10.2, 표 3). 기존 Info(pdf-lib가 쓴 Producer·날짜)를 읽어 맞추는 대신, Info와 XMP를 같은 입력값에서 함께 생성해 일치를 보장한다.
- Info에는 다음 항목만 넣는다: `/Producer`, `/CreationDate`, `/ModDate`, `/Trapped`, `/GTS_PDFXVersion`. `dc:title`은 XMP에만 넣는다(표 3의 대응 항목을 Info에 넣을 의무는 없다).

**AD-4 링크 주석은 PDF/X-4 모드에서 만들지 않는다.**
- 6.17은 TrapNet·PrinterMark 이외 주석의 Rect를 BleedBox(없으면 TrimBox) 밖에 두도록 요구하고, 6.18은 Action을 금지한다. 링크 주석은 두 조항을 동시에 어긴다.
- 목차(Outlines)는 카탈로그 항목이고 Action이 아니므로 유지한다.

**AD-5 PDF/X-4 모드에서는 TrimBox를 항상 설정한다.**
- bleed가 0이고 마크가 없어도 `TrimBox = [0 0 mediaW mediaH]`를 넣는다. ArtBox는 넣지 않는다(둘 다 있으면 안 된다). BleedBox는 선택 항목이라 그대로 두지 않는다.

**AD-6 글리프 누락은 기본적으로 오류로 처리한다.**
- `.notdef` 참조는 규격 위반이다. 모르는 글자가 인쇄물에 네모 박스로 나오는 것보다 작업 실패가 낫다.
- 정책은 `missingGlyphPolicy: 'error' | 'skip'`이고 기본값은 `'error'`이다. 공백·제어 문자 등 보이지 않는 문자는 글리프가 없어도 그리지 않고 건너뛴다.

**AD-7 EPS/PDF 아트워크는 Ghostscript로 정규화한 뒤 린트한다.**
- 6.4.3.2에 따라 CMYK OutputIntent 아래에서는 DeviceRGB를 쓸 수 없다. Ghostscript 호출에 검증된 플래그 묶음을 추가해 RGB를 DeviceCMYK로 변환한다.
- 변환 뒤 스니펫을 린트한다. 위반이 남아 있으면 작업을 실패시킨다(파일과 위반 항목을 메시지에 적는다). 내용을 조용히 지우는 방식은 쓰지 않는다.

**AD-8 특별색은 기본적으로 Process CMYK로 변환한다.**
- 저장소의 TIFF 분판은 C/M/Y/K 네 판만 만든다. 특별색을 Process로 바꾸면 EPS 여러 개를 한 문서에 넣을 때 같은 이름의 특별색이 다른 대체색을 갖으면 안 된다는 규칙(6.4.3.4)을 신경 쓸 필요가 없다.
- 옵션 `spotColors: 'convert' | 'preserve'`의 기본값은 `'convert'`이다. `'preserve'`는 특별색을 유지하되 대체 색공간 검사만 한다.

**AD-9 래스터 이미지의 ICC는 "의도와 같으면 제거, 다르면 유지"한다.**
- 입력 ICC가 OutputIntent 프로파일과 바이트 단위로 같으면 ICCBased로 쓰면 안 된다(6.4.3.3). 프로파일을 떼어 DeviceCMYK로 쓴다. 의미는 같고 파일은 작아진다(실측: 1.7MB → 2KB).
- 다른 ICC가 붙어 있으면 그대로 둔다. ICCBased 4색은 규격상 허용되고, 떼어내면 색이 틀어진다.

**AD-10 검증 규칙은 한 곳에만 둔다.**
- 린트(작은 스니펫, pdf-lib로 읽음)와 검증기(최종 파일, 스트리밍으로 읽음)는 같은 규칙을 써야 한다. 규칙은 순수 함수로만 모으고, 두 reader가 각각 데이터를 규칙의 입력 형태로 맞춘다.

**AD-11 ICC 바이트와 OutputIntent 프리셋은 앱이 주입한다.**
- 렌더러는 바이트를 받는다(폰트·색과 같은 방식). 렌더러가 저장소나 환경변수를 읽지 않는다.
- 저장소에는 새 ICC 바이너리를 넣지 않는다(§9 승인 항목). 프리셋은 코드 상수로 ID와 파일 이름만 정의하고, 실제 파일은 배포 환경의 디렉터리에서 읽는다.

**AD-12 Ghostscript의 PDF/X 모드는 운영 경로로 쓰지 않는다.**
- Ghostscript는 `-dPDFX=4`를 지원한다(실측). 그러나 문제가 있으면 조용히 일반 PDF로 되돌리고, 입력 앞에 PostScript 프리픽스를 붙여야 하고, 내용을 다시 쓴다. 산출물 비교용 참조 구현으로만 쓴다.

### 3.3 옵션 계약

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/types.ts`

```ts
/** PDF/X-4 출력 조건. ICC 바이트는 호출자가 제공한다. */
export type Pdfx4OutputIntent = {
  /** 레지스트리 Reference Name 또는 설명 문자열. 비어 있으면 안 된다. */
  outputConditionIdentifier: string;
  /** 사람이 읽을 수 있는 출력 조건 설명. 권장. */
  outputCondition?: string;
  /** 등록된 조건일 때만 'http://www.color.org'. 미등록이면 생략. */
  registryName?: 'http://www.color.org';
  /** registryName이 없을 때 필수. */
  info?: string;
  /** ICC 출력 장치 프로파일 원본 바이트(prtr, CMYK). */
  iccProfile: Uint8Array;
  /** 로깅용 프로파일 이름. */
  iccProfileName?: string;
};

export type MissingGlyphPolicy = 'error' | 'skip';
export type SpotColorPolicy = 'convert' | 'preserve';

export type Pdfx4Options = {
  outputIntent: Pdfx4OutputIntent;
  /** XMP dc:title. 빈 문자열 불가. */
  documentTitle: string;
  /** xmpMM:DocumentID를 결정적으로 만들기 위한 키(작업 UID 등). */
  documentKey?: string;
  missingGlyphPolicy?: MissingGlyphPolicy;
  spotColors?: SpotColorPolicy;
  /** 기본 true. false이면 스탬프 뒤 검증기를 생략한다(성능 측정용). */
  validateOutput?: boolean;
};
```

규칙:

- `registryName`이 있으면 `outputConditionIdentifier`는 ICC 레지스트리의 Reference Name이어야 한다(예: `FOGRA39`). 데이터 파일 이름(`FOGRA39L`)이나 제품명(`Japan Color 2001 Coated`)은 쓸 수 없다.
- `registryName`이 없으면 `info`가 있어야 한다.
- ICC는 장치 클래스 `prtr`, 색공간 `CMYK`여야 한다. GRAY 프로파일은 받지 않는다(문서 내용이 DeviceCMYK이기 때문).

전달 경로(기존 `printMarks`와 동일한 경로):

```
DocumentPdfInput.pdfx  → renderPdf(options.pdfx)
GenerateBookPdfInput.pdfx → renderPdf(options.pdfx)
RenderPdfOptions.pdfx
```

### 3.4 OutputIntent 프리셋

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/output-intent-presets.ts`

| 프리셋 ID | OutputConditionIdentifier | RegistryName | ICC 파일 이름 | 비고 |
|---|---|---|---|---|
| `wan-ifra-newspaper26v5` | `WAN-IFRAnewspaper26v5` | 없음 | `WAN-IFRAnewspaper26v5.icc` | 신문 냉형. 레지스트리 미등록 |
| `fogra39` | `FOGRA39` | `http://www.color.org` | `ISOcoated_v2_eci.icc` | 상업 오프셋 코티드. 한국 인쇄소 공개 규격에서 명시됨 |
| `japan-color-2001-coated` | `Japan Color 2001 Coated` | 없음 | `JapanColor2001Coated.icc` | 한국·일본에서 널리 쓰이는 조건 |

- `fogra39`·`japan-color-2001-coated`의 ICC 파일은 저장소에 없다. 배포 환경의 `PDFX4_ICC_DIR`에 두어야 한다(§9).
- 라이선스(§8.3): `ISOcoated_v2_eci.icc`는 라이선스 문구를 함께 배포하고 추가 요금이 없으면 소프트웨어 번들이 허용된다. Adobe 배포본 `JapanColor2001Coated.icc`·`Coated FOGRA39`는 Adobe 번들 계약으로 허용된다. `PSOcoated_v3.icc`는 ECI의 서면 허락 없이는 배포할 수 없다.

### 3.5 스탬프: 바이트 설계

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/stamp-pdfx4.ts`

```ts
export type StampPdfx4Options = {
  inputPath: string;
  /** inputPath와 다른 경로여야 한다. */
  outputPath: string;
  xmpMetadata: Uint8Array;
  outputIntent: Pdfx4OutputIntent;
  producer: string;
  stampedAt: Date;
};

export const stampPdfx4 = async (options: StampPdfx4Options): Promise<void>;
```

입력 계약(어긋나면 Error):

- 클래식 xref 테이블 하나. 트레일러에 `/Prev`·`/XRefStm`·`/Encrypt`가 없어야 한다. 이는 pdf-lib `save({ useObjectStreams: false })`와 `mergePdfs`의 산출물이다.
- 전 객체가 gen 0.

절차:

1. 파일 끝 64KiB를 읽어 마지막 `startxref`의 값을 `xrefStart`로 읽는다. `xrefStart` 위치의 4바이트가 `xref`인지 확인한다.
2. `[xrefStart, fileSize)`를 읽어 xref 표와 트레일러를 파싱한다(공유 파서 사용, WU A1). 결과: 객체별 오프셋 맵, 트레일러 `/Root`·`/Info`·`/Size`.
3. 카탈로그 객체의 범위 `[catOffset, catEnd)`를 구한다(`catEnd`는 다음 객체 오프셋, 없으면 `xrefStart`). 카탈로그에서 `/Pages` 참조와 `/Outlines` 참조(gen 0)를 읽는다. 그 밖의 키가 있으면 경고 로그와 함께 버린다(예: `/PageMode`, `/Names`, `/OpenAction`).
4. 출력 헤더를 쓴다: `%PDF-1.6\n%\xE2\xE3\xCF\xD3\n`.
5. `[firstObjOffset, catOffset)`와 `[catEnd, xrefStart)`를 스트리밍 복사한다. `firstObjOffset`은 xref에서 가장 작은 오프셋이다.
6. 새 객체를 덧붙인다. 번호는 다음과 같이 배정한다.
   - 카탈로그: 기존 `/Root` 번호를 그대로 쓴다.
   - Info, OutputIntent, ICC 스트림, 메타데이터 스트림: `Size`부터 차례로 4개.
   - 기존 Info가 간접 참조면 그 객체는 복사하지 않는다(xref에서 free로 표시).
7. 남은 객체의 새 오프셋은 계산으로 구한다(`old < catOffset`이면 `newHeaderLen + (old − firstObjOffset)`, 아니면 여기서 `(catEnd − catOffset)`를 뺀 값).
8. 클래식 xref 표와 트레일러를 쓴다.

```
xref
0 <Size + 4>
0000000000 65535 f 
OOOOOOOOOO 00000 n␠␊   ← 사용 중 객체. 정확히 20바이트(10자리 오프셋, 공백 구분)
… (객체 번호 1부터 Size − 1까지 하나씩) …
trailer
<<
/Size <Size + 4>
/Root <rootNum> 0 R
/Info <infoNum> 0 R
/ID [<32자리 hex> <32자리 hex>]
>>
startxref
<새 xref 시작 오프셋>
%%EOF
```

- 없는 번호와 버린 기존 Info 번호는 `0000000000 65535 f`로 쓴다.
- 트레일러 키 순서는 `/Size`, `/Root`, `/Info`, `/ID`로 고정한다.

새로 쓰는 객체의 형식(개행은 `\n`):

```
<infoNum> 0 obj
<<
/Producer (…)
/CreationDate (D:YYYYMMDDHHmmSSZ)
/ModDate (D:YYYYMMDDHHmmSSZ)
/Trapped /False
/GTS_PDFXVersion (PDF/X-4)
>>
endobj

<oiNum> 0 obj
<<
/Type /OutputIntent
/S /GTS_PDFX
/OutputConditionIdentifier (…)
/OutputCondition (…)            ← outputCondition이 있을 때만
/RegistryName (http://www.color.org)   ← registryName가 있을 때만
/Info (…)                       ← registryName가 없을 때만(필수)
/DestOutputProfile <iccNum> 0 R
>>
endobj

<iccNum> 0 obj
<<
/N 4
/Length <바이트 수>
>>
stream
<ICC 원본 바이트, 무압축>
endstream
endobj

<mdNum> 0 obj
<<
/Type /Metadata
/Subtype /XML
/Length <바이트 수>
>>
stream
<XMP UTF-8 바이트, Filter 없음>
endstream
endobj

<rootNum> 0 obj
<<
/Type /Catalog
/Pages <pagesNum> 0 R
/Outlines <outlinesNum> 0 R    ← 기존에 있을 때만
/OutputIntents [<oiNum> 0 R]
/Metadata <mdNum> 0 R
>>
endobj
```

- `/Length`는 `stream\n` 뒤부터 `endstream` 직전의 개행 전까지의 정확한 바이트 수다. ICC 안에 `endstream`과 비슷한 바이트가 있어도 `/Length`가 정확하면 문제 없다.
- 메타데이터 스트림에는 `/Filter`를 넣지 않는다(6.10.1).
- 문자열은 §3.7의 규칙으로 인코딩한다.

### 3.6 trailer `/ID`

- `/ID`는 바이트 문자열 두 개이다. 처음 쓸 때 두 값은 같다(ISO 32000-1 14.4).
- 표준이 권장하는 계산: 현재 시각, 파일 위치, 파일 크기, Info 사전의 모든 값. 파일 바이트 전체의 해시는 표준의 방식이 아니다.
- 구현: `ID = MD5(creationDatePdf + "|" + outputPath 절대경로 + "|" + 최종 바이트 수 + "|" + Producer + "|" + GTS_PDFXVersion)`를 소문자 32자리 hex로 쓴다.
- 최종 바이트 수는 트레일러를 쓰기 전에 알 수 있다. 트레일러 문자열의 길이는 hex 자릿수가 고정이므로 먼저 계산한다.
- 이 값은 재현 가능할 필요가 없다. 고유하면 충분하다.

### 3.7 문자열 인코딩

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/pdf-strings.ts`

```ts
export const encodePdfTextString = (value: string): Buffer;
```

- 값이 ASCII 인쇄 가능 문자(0x20–0x7E)로만 되어 있으면 리터럴 문자열 `(…)`을 쓴다. `\`, `(`, `)`는 앞에 `\`를 붙인다.
- 그 외(한글 포함)는 UTF-16BE with BOM을 16진수 문자열 `<FEFF…>`로 쓴다.
- `/GTS_PDFXVersion`의 Info 값은 PDFDocEncoding이어야 한다(6.10.2). 값은 항상 ASCII `PDF/X-4`이므로 리터럴 문자열로 쓴다.

### 3.8 XMP 패킷

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/xmp-metadata.ts`

```ts
export type BuildXmpMetadataInput = {
  title: string;
  producer: string;
  creatorTool: string;
  documentId: string;      // uuid: 접두사를 포함하지 않는 36자 문자열
  createdAt: Date;         // UTC
};
export const buildPdfx4XmpMetadata = (input: BuildXmpMetadataInput): Buffer;
```

템플릿(`⇥`·`⇤`는 설명용 표시이며 실제 출력에 넣지 않는다):

```
<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
      xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">
   <dc:title>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">⇥XML 이스케이프한 제목⇤</rdf:li>
    </rdf:Alt>
   </dc:title>
   <pdf:Producer>⇥…⇤</pdf:Producer>
   <xmp:CreatorTool>⇥…⇤</xmp:CreatorTool>
   <xmp:CreateDate>YYYY-MM-DDThh:mm:ssZ</xmp:CreateDate>
   <xmp:ModifyDate>YYYY-MM-DDThh:mm:ssZ</xmp:ModifyDate>
   <xmp:MetadataDate>YYYY-MM-DDThh:mm:ssZ</xmp:MetadataDate>
   <pdf:Trapped>False</pdf:Trapped>
   <xmpMM:DocumentID>uuid:xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx</xmpMM:DocumentID>
   <xmpMM:VersionID>1</xmpMM:VersionID>
   <xmpMM:RenditionClass>default</xmpMM:RenditionClass>
   <pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
⇥약 2,000바이트의 공백 패딩(약 100자마다 개행)⇤
<?xpacket end="w"?>
```

규칙:

- 헤더 처리 명령에는 `begin`과 `id`만 넣는다. `bytes`·`encoding` 속성은 넣지 않는다(6.10.3).
- `begin` 값은 코드에서 `"\uFEFF"` 이스케이프로 만든다(소스에 문자 그대로 넣지 않는다).
- `pdfxid` 네임스페이스만 쓴다. Adobe의 `pdfx:`(X-4 이전 세대)와 혼동하지 않는다. `pdfxid` 네임스페이스에는 `GTS_PDFXVersion` 외의 속성을 넣지 않는다(6.11).
- Info에 없는 항목을 넣지 않는다. 표 3의 대응 관계는 다음과 같다: Producer↔`pdf:Producer`, CreationDate↔`xmp:CreateDate`, ModDate↔`xmp:ModifyDate`, Trapped↔`pdf:Trapped`, GTS_PDFXVersion↔`pdfxid:GTS_PDFXVersion`.
- 날짜 세 개는 같은 시각이다. PDF 날짜 `D:YYYYMMDDHHmmSSZ`와 XMP 날짜 `YYYY-MM-DDThh:mm:ssZ`는 같은 UTC 시각을 가리킨다.
- 제목·Producer·CreatorTool에는 XML 이스케이프(`& < > " '`)를 적용한다.
- `documentId`는 `documentKey`가 있으면 `MD5(documentKey)`에서 UUID v4 형식으로 만들고(버전·변형 비트 설정), 없으면 `randomUUID()`를 쓴다.

### 3.9 ICC 검사

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/icc-profile.ts`

```ts
export type IccProfileInfo = {
  size: number;
  deviceClass: 'prtr' | string;
  colorSpace: 'CMYK' | 'GRAY' | 'RGB ' | string;
  version: string;
  isPdfx4CmykOutputProfile: boolean;
};
export const inspectIccProfile = (bytes: Uint8Array): IccProfileInfo;
export const md5Hex = (bytes: Uint8Array): string;
```

- 크기가 128바이트 미만이거나 36바이트 위치의 시그니처가 `acsp`가 아니면 잘못된 프로파일로 본다.
- 12–15바이트가 장치 클래스, 16–19바이트가 색공간이다.
- `isPdfx4CmykOutputProfile`는 클래스가 `prtr`이고 색공간이 `CMYK`일 때만 true다.

### 3.10 이미지 경로

#### 3.10.1 Ghostscript(EPS/PDF 입력)

`packages/imaging/src/image/image-to-pdf.ts`의 `convertImageToPdf`에 선택 인자를 추가한다.

```ts
export type Pdfx4ArtworkOptions = {
  spotColors: SpotColorPolicy;
  /** OutputIntent ICC의 MD5. ICCBased 동일성 검사에 쓴다. */
  outputIntentIccMd5?: string;
};
export async function convertImageToPdf(
  inputPath: string,
  outputPath: string,
  originalDpi: number,
  options?: { pdfx4?: Pdfx4ArtworkOptions },
): Promise<void>;
```

PDF/X-4 모드의 Ghostscript 인자(전 항목 gs 10.08.1에서 동작 확인):

```
gs -q -dBATCH -dNOPAUSE
   -sDEVICE=pdfwrite -dEPSCrop
   -dCompatibilityLevel=1.6
   -sColorConversionStrategy=CMYK -dProcessColorModel=/DeviceCMYK
   -dEmbedAllFonts=true -dSubsetFonts=true -dEmbedSubstituteFonts=true
   -dAutoFilterColorImages=false -dAutoFilterGrayImages=false
   -dColorImageFilter=/FlateEncode -dGrayImageFilter=/FlateEncode
   -dMonoImageFilter=/CCITTFaxEncode
   -dPassThroughJPEGImages=false -dPassThroughJPXImages=false
   -dCompressPages=true
   -dPreserveOverprintSettings=true
   -dPreserveHalftoneInfo=false -dTransferFunctionInfo=/Remove
   -dPreserveOPIComments=false
   -dWriteObjStms=false -dWriteXRefStm=false
   [-dPreserveSeparation=false -dPreserveDeviceN=false]   ← spotColors === 'convert'일 때
   -sOutputFile="<출력>"
   "<입력>"
```

알아둘 사실:

- `-dPDFSETTINGS=/prepress`는 쓰지 않는다. 색을 그대로 두고(`LeaveColorUnchanged`) 이미지를 DCT로 인코딩하며 JPEG 통과를 켠다. 이 호출은 PDF/X-4 모드에서 `/prepress`를 빼고 위 플래그를 개별적으로 쓴다.
- `-dPreserveHalftones`라는 플래그는 없다. 올바른 이름은 `-dPreserveHalftoneInfo`다.
- `-dOverrideICC`는 CMYK 강제 스위치가 아니다. 쓰지 않는다.
- `-dHaveTransparency=false`와 1.4 미만의 `-dCompatibilityLevel`은 투명도를 평탄화하므로 쓰지 않는다.
- Ghostscript는 LZW를 출력하지 않는다.
- 글꼴이 없을 때 Ghostscript는 대체 글꼴을 임베드한다. 실패하지 않고 글자 모양이 바뀐다. 린트는 통과하지만 내용은 다를 수 있다. 이 동작은 현재와 같다.

PDF/X-4 모드가 아니면 기존 인자를 그대로 쓴다(기존 호출 변경 없음).

#### 3.10.2 ImageMagick(래스터 입력)

PDF/X-4 모드의 인자:

```
magick identify -format "%[profiles]" "<입력>[0]"                  ← 1단계
magick "<입력>[0]" "<임시>.icc"                                     ← 2단계(ICC가 있을 때만)
magick -density <dpi> "<입력>[0]" -colorspace CMYK [+profile icc] -compress zip "<출력>"
```

- 1단계 결과를 영숫자가 아닌 문자로 나눴을 때 `icc` 또는 `icm`이 있으면 ICC가 있는 것이다.
- 2단계로 꺼낸 프로파일의 MD5가 `outputIntentIccMd5`와 같으면 `+profile icc`를 넣는다. 다르면 넣지 않는다.
- `+profile icc`는 `-colorspace CMYK` 뒤에 와야 한다(이미 CMYK인 이미지는 변환을 건너뛰므로).
- `-compress zip`은 `/FlateDecode`다. `-compress lzw`는 쓰지 않는다.
- ImageMagick은 항상 8비트로 쓴다. 투명한 PNG의 알파는 CMYK 변환에서 사라진다. 둘 다 현재와 같다.
- `-define pdf:use-trimbox=true`는 읽기 전용 설정이다. 쓰기에는 영향이 없다. 기존 인자이므로 그대로 둔다.

#### 3.10.3 클리핑 패스

변경 없음. 다음 동작이 PDF/X-4 모드에서도 그대로 유지되어야 한다.

- 8BIM 클리핑 패스 추출(`magick identify -format "%[8BIM:1999,2998]"`)과 Inkscape 폴백
- 추가 채널 마스크의 Potrace 변환
- `transformSvgPathToPdfOps`로 만드는 벡터 `W n` 클립
- 프레임 모양(모서리 반경·타원) 클립과 불투명도 ExtGState

이들은 모두 벡터 연산자라 PDF/X-4 규칙에 걸리지 않는다. 변환 결과물만 바뀐다(색·필터·폰트).

#### 3.10.4 스니펫 린트

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/lint-pdf-doc.ts`

```ts
export const lintPdfx4ArtworkFile = async (
  sourcePdfBytes: Uint8Array,
  context: { outputIntentIccMd5?: string; spotColors: SpotColorPolicy },
): Promise<Pdfx4Violation[]>;
```

- `imageToPdfSnippet`이 원본 PDF를 `embedPdf`하기 전에 호출한다.
- 위반이 있으면 `Error`를 던진다. 메시지 형식: `Pdfx4Artwork: <파일 경로> — <위반 코드>: <설명>`.

### 3.11 검증 규칙(단일 소스)

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts`

규칙은 순수 함수다. 입력은 reader가 만든 표현(이름·숫자·불리언·참조·배열만으로 된 사전·배열 트리)이다. 두 reader가 같은 규칙을 공유한다.

| 규칙 ID | 내용 | 규격 |
|---|---|---|
| R-FONT-EMBED | 모든 폰트 사전이 FontDescriptor에 `/FontFile`, `/FontFile2`, `/FontFile3` 중 하나를 갖는다. Type0 폰트는 `DescendantFonts[0]`의 FontDescriptor를 본다 | 6.5.1 |
| R-CS-DEVICE | 인쇄 리소스에 `/DeviceRGB`, `/DefaultRGB`가 없다. `/DeviceGray`는 허용. `/DefaultGray`·`/DefaultCMYK`는 규격상 가능하지만 v1에서는 지원하지 않으므로 위반으로 처리한다 | 6.4.3.2 |
| R-CS-ICC-IDENT | 4색 ICCBased의 프로파일이 OutputIntent와 같지 않다 | 6.4.3.3 |
| R-CS-ICC-OPM | 4색 ICCBased가 있는 리소스에 `/OPM 1`인 ExtGState가 없다 | 6.4.3.3 |
| R-CS-SPOT | `preserve` 모드에서 Separation/DeviceN의 대체 색공간이 DeviceCMYK·DeviceGray·ICCBased다. `convert` 모드에서는 Separation/DeviceN이 없다 | 6.4.3.4 |
| R-EXTGSTATE | `/TR`, `/HTP`가 없다. `/TR2`는 `/Default`만 허용 | 6.13 |
| R-HALFTONE | HalftoneType이 1 또는 5이고 `/HalftoneName`이 없다 | 6.13 |
| R-BLEND | `/BM` 값이 PDF Reference의 표준 목록에 있다 | 6.20 |
| R-XOBJECT | Subtype이 Form 또는 Image다. `/OPI`, `/Ref`, `/Subtype2`, `/Alternates`가 없다 | 6.7, 6.14, 6.16 |
| R-FILTER | `/LZWDecode`, `/Crypt`가 없다. JPXDecode는 v1에서 허용하지 않는다 | 6.8 |
| R-IMAGE-INTENT | 이미지 `/Intent`가 4개의 표준 값 중 하나다 | 6.23 |
| R-FONT-NAME | BaseFont와 색상 이름이 6.6의 인코딩 규칙을 지킨다 | 6.6 |
| R-ANNOT | 페이지에 `/Annots`가 없다(v1: 이 파이프라인은 주석을 만들지 않는다) | 6.17 |
| R-ENCRYPT | 파일이 암호화되지 않았다 | 6.15 |
| R-OP-RGB | 콘텐츠 스트림에 `rg`, `RG` 연산자와 `/DeviceRGB`(또는 `/DefaultRGB`) 피연산자의 `cs`/`CS`가 없다 | 6.4.3.2 |
| R-RI | `ri` 연산자의 피연산자가 4개의 표준 값 중 하나다 | 6.23 |

### 3.12 최종 파일 검증기

정의 위치: `packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.ts`

```ts
export type Pdfx4Violation = { ruleId: string; message: string; objectRef?: string };
export type Pdfx4ValidationReport = { passed: boolean; violations: Pdfx4Violation[] };
export const validatePdfx4 = async (inputPath: string): Promise<Pdfx4ValidationReport>;
```

전 파일을 메모리에 올리지 않는다. 파일 핸들로 구간을 읽어 검사한다.

| 검사 | 조항 | 방법 |
|---|---|---|
| V-HEADER | 범위 | 파일이 `%PDF-1.6`으로 시작한다 |
| V-XREF | 6.8 등 | 클래식 xref가 파싱되고 트레일러에 `/Prev`·`/XRefStm`·`/Encrypt`가 없다 |
| V-ID | 6.10.4 | `/ID`가 16바이트 이상의 hex 문자열 두 개다 |
| V-CATALOG-OI | 6.4.2.1 | `/OutputIntents`에 `/S /GTS_PDFX`인 사전이 정확히 하나다. `OutputConditionIdentifier`와 `DestOutputProfile`이 있고 `DestOutputProfileRef`가 없다. `RegistryName`이 없으면 `Info`가 있다 |
| V-ICC | 6.4.2.1 | `DestOutputProfile` 스트림이 `/N 4`이고 `inspectIccProfile`가 통과한다 |
| V-XMP | 6.10, 6.11 | 카탈로그 `/Metadata`가 있고 스트림 사전에 `/Filter`가 없다. 필수 문자열이 모두 있다(아래) |
| V-INFO | 6.9, 6.10.2 | Info의 Producer·CreationDate·ModDate·Trapped·GTS_PDFXVersion이 XMP 대응 값과 같다. Trapped는 `False`다 |
| V-BOXES | 6.12 | 모든 페이지에 TrimBox 또는 ArtBox 중 하나만 있다. 박스 포함 관계(Media ⊇ Crop ⊇ Bleed ⊇ Trim/Art)가 성립한다 |
| V-RESOURCES | 표 3.11 | 페이지와 Form XObject의 리소스를 재귀 순회하며 표 3.11의 규칙을 적용한다 |
| V-CONTENT | 6.4.3.2 | 콘텐츠 스트림을 풀어 `R-OP-RGB`, `R-RI`를 적용한다 |

XMP 필수 문자열: `pdfxid:GTS_PDFXVersion` 값 `PDF/X-4`, 비어 있지 않은 `dc:title`, `xmp:CreateDate`, `xmp:ModifyDate`, `xmp:MetadataDate`, `xmpMM:DocumentID`, `xmpMM:VersionID`, `xmpMM:RenditionClass`, `xmp:CreatorTool`, `pdf:Producer`, `pdf:Trapped`.

구현 메모:

- 객체 사전만 필요한 검사는 객체 앞부분(스트림이면 `stream` 키워드 직전)만 읽는다.
- `/Length`가 간접 참조일 수 있다(pdf-lib가 그렇게 쓴다). 콘텐츠 스트림을 읽을 때는 참조를 해결한다.
- 콘텐츠 스트림 토큰화는 문자열·16진수 문자열·주석·인라인 이미지(`BI`…`EI`)를 건너뛴다. 인라인 이미지는 `/L`이 있으면 그 길이만큼 건너뛰고, 없으면 공백으로 구분된 `EI`를 찾는다.
- 페이지 트리는 `/Kids`를 재귀 순회한다. MediaBox는 `/Parent` 체인에서 상속받은 값을 쓴다.

### 3.13 앱 연결

#### 3.13.1 공통

- 환경변수 `PDFX4_ICC_DIR`: 프리셋의 ICC 파일이 있는 디렉터리. 두 pdf-gen 앱은 기존 코드와 같이 `process.env`를 쓴다(Node 전용 CLI·데몬이라 `import.meta.env`를 쓰지 않는다).
- 두 앱의 `.env.example`에 항목을 추가한다.
- 두 앱은 같은 로더 함수가 필요하다. `@publix/pdf-renderer`에 두어 양쪽이 가져다 쓴다: `loadPdfx4OutputIntent({ presetId, iccDir }) → Promise<Pdfx4OutputIntent>`. 파일을 읽어 `inspectIccProfile`로 검사한다.

#### 3.13.2 CTS

| 계층 | 파일 | 변경 |
|---|---|---|
| DB | `packages/cts/db/prisma/schema.prisma` `OutputInfo`(774–793) | `pdfStandard String? @map("pdf_standard")`, `pdfx4OutputIntent String? @map("pdfx4_output_intent")` 추가. migration 필요(§9) |
| DB 문서 | `docs/db-schema.md` | 컬럼 두 개 동기화 |
| DTO | `packages/cts/dto/src/output-info/output-info.schema.ts` | 생성·수정 스키마에 `pdfStandard: z.enum(['NONE', 'PDFX4'])`, `pdfx4OutputIntent: z.string().nullable()` 추가 |
| DTO | `packages/cts/dto/src/output-info/output-info.response.ts` | 응답에 두 필드 추가 |
| API | `apps/cts/api/src/modules/admin/output-info/output-info.service.ts` `create`(108)·`update`(132) | 두 필드를 저장한다. `pdfStandard === 'PDFX4'`인데 `pdfx4OutputIntent`가 없으면 400 |
| worker | `apps/cts/pdf-gen/src/lib/print-control.ts` `PrintControlOutput` | `pdfStandard`, `pdfx4OutputIntent` 추가. `fetchPrintControl`(122–133)의 select에 포함 |
| worker | `apps/cts/pdf-gen/src/press/press.ts`(17–29) | `pdfStandard === 'PDFX4'`이면 `pdfx` 옵션을 만들어 넘긴다 |
| UI | `apps/cts/layout/src/components/output-info/output-info-dialog.tsx`(53–63, 411–435) | "PDF 표준" 선택(없음/PDF/X-4)과 "출력 의도" 선택 추가 |

CTS가 스탬프에 넘기는 값:

- `documentTitle`: PrintControl 대상의 `uid`
- `documentKey`: `${uid}@${version}`

#### 3.13.3 DTP

| 계층 | 파일 | 변경 |
|---|---|---|
| DTO | `packages/dtp/dto/src/output-job/output-job.schema.ts` `exportPdfOptionsSchema` | `pdfx4: z.object({ outputIntent: z.string().min(1).max(64) }).strict().optional()` 추가 |
| DTO | `packages/dtp/dto/src/output-job/preset-resolution.ts` | `ResolvedOutputOptions`에 `pdfx4?`를 추가하고 그대로 통과시킨다 |
| worker | `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts` `extractOutputOptions`(134–182) | `pdfx4` 파싱·검증 추가. 형식이 맞지 않거나 `outputIntent`가 `PDFX4_OUTPUT_INTENT_PRESET_IDS`에 없으면 `BookContentInvalidError` |
| worker | 같은 파일 BOOK 호출(586–609), DOCUMENT 호출(691–700) | `pdfx` 옵션을 전달 |
| 설정 | `apps/dtp/pdf-gen/.env.example` | `PDFX4_ICC_DIR` |

- `@publix/dtp-dto`는 `@publix/pdf-renderer`를 의존하지 않는다. 프리셋 ID 목록을 DTO로 가져오면 두 패키지가 결합된다. 그래서 DTO는 문자열로 받고 worker가 ID가 프리셋 목록에 있는지 검증한다. 프리셋 목록의 단일 출처는 `@publix/pdf-renderer`다.
- `OutputJob.options`(Json)에 저장되므로 DB migration이 필요 없다.
- `documentTitle`·`documentKey`는 OutputJob의 `uid`를 쓴다.

---

## 4. 규격 요구사항 매트릭스

| 조항 | 요구(요지) | 현재 | 조치 | 검증 |
|---|---|---|---|---|
| 5 | 준수는 `pdfxid:GTS_PDFXVersion`으로 식별한다 | 없음 | 스탬프 | V-XMP |
| 6.1.2 | 면별 분판 페이지 객체를 쓰지 않는다 | 해당 없음 | 없음 | — |
| 6.3 | 모든 인쇄 요소가 한 파일에 있다 | 충족 | 없음 | — |
| 6.4.2.1 | `S /GTS_PDFX` OutputIntent가 정확히 하나. `DestOutputProfile`은 `prtr` ICC | 없음 | A5 | V-CATALOG-OI, V-ICC |
| 6.4.3.2 | 장치 색공간은 OutputIntent와 같거나 CMYK 조건의 DeviceGray만 | EPS에서 RGB 유입 | B1 | 린트·V-CONTENT |
| 6.4.3.3 | 4색 ICCBased는 OutputIntent와 같으면 안 되고 오버프린트 모드가 0이어야 한다 | 미검증 | A7 | 린트·V-RESOURCES |
| 6.5.1 | 모든 폰트 임베드 | 본문은 충족, EPS는 위험 | B1, A7 | 린트·V-RESOURCES |
| 6.5.2 | `.notdef` 글리프 참조 금지 | 차단 장치 없음 | A9 | 테스트 |
| 6.6 | 이름의 인코딩 규칙 | 미검증 | 규칙 R-FONT-NAME | V-RESOURCES |
| 6.7 | OPI·Ref 없음 | 미검증 | 린트 | 린트·V-RESOURCES |
| 6.8 | LZWDecode·Crypt 금지 | 충족(예상) | 규칙 R-FILTER | V-RESOURCES |
| 6.9 | `pdf:Trapped`은 True 또는 False | 없음 | 스탬프 | V-INFO |
| 6.10.1 | 카탈로그 `/Metadata` 필수, 스트림에 Filter 없음 | 없음 | 스탬프 | V-XMP |
| 6.10.2 | Info와 XMP의 대응 값 일치 | 해당 없음 | A4, A5 | V-INFO |
| 6.10.4 | `dc:title`·CreateDate·ModifyDate·MetadataDate·DocumentID·VersionID·RenditionClass 필수. trailer `/ID` 필수 | 없음 | 스탬프 | V-XMP, V-ID |
| 6.11 | `pdfxid:GTS_PDFXVersion` 값은 `PDF/X-4`. Info에 `GTS_PDFXConformance` 금지 | 없음 | A4, A5 | V-XMP |
| 6.12 | 모든 페이지에 TrimBox 또는 ArtBox 중 하나. 박스 포함 관계 | bleed 0일 때 누락 | A9 | V-BOXES |
| 6.13 | ExtGState에 TR·HTP 금지, TR2는 Default만. HalftoneType 1 또는 5 | 충족(예상) | 규칙 | V-RESOURCES |
| 6.15 | Encrypt 사전 없음 | 충족 | 없음 | V-XREF |
| 6.16 | DefaultForPrinting인 대체 이미지 금지 | 해당 없음 | 규칙 | V-RESOURCES |
| 6.17 | 주석 Rect는 BleedBox(또는 TrimBox) 밖 | 링크 주석 위반 | A9 | A10 테스트, V-RESOURCES |
| 6.18 | Action·JavaScript 금지 | 링크 주석 위반 | A9 | A10 테스트 |
| 6.20 | 투명도 허용, BM은 표준 값만 | 충족 | 규칙 | V-RESOURCES |
| 6.23 | 렌더링 의도 4종 제한 | 충족 | 규칙 | V-CONTENT |
| 6.24 | Optional Content 조건 | 사용 안 함 | 없음 | — |
| 6.25 | PDF Reference의 구조 한계 준수 | 충족 | 없음 | — |

---

## 5. 구현 단계

공통 규칙(모든 WU에 적용):

- 함수·화살표 함수·클래스에 JSDoc를 단다(`@param`, `@returns`, `@throws` 필수). 분기가 복잡한 로직에는 `@example`을 넣는다.
- 화살표 함수, `type` 우선, `any` 금지, 명시적 반환 타입.
- 로거는 `createLogger('<이름>')`를 쓴다. `console.*` 금지.
- 새 패키지 의존성은 추가하지 않는다(`node:crypto`, `node:zlib`, `node:stream`만 쓴다).
- 각 WU가 끝나면 해당 패키지 디렉터리에서 `pnpm tsc --noEmit`과 해당 테스트를 실행한다.
- 새 디렉터리 `packages/pdf-renderer/src/document-pdf/pdfx4/`에 `index.ts` 배럴을 만들고 로컬 모듈만 내보낸다. 공개 API는 `packages/pdf-renderer/src/document-pdf/index.ts`에 `export * from './pdfx4/index.js';`로 추가한다.

### Phase A — 렌더러 코어

**A1. 클래식 xref 파서 분리·재사용** — `packages/pdf-renderer/src/document-pdf/merge-pdfs.ts`, `packages/pdf-renderer/src/document-pdf/classic-xref-reader.ts`(신규)

- `merge-pdfs.ts`의 `parseChunkXref`(91–149)를 세 조각으로 나눈다. 동작과 오류 메시지는 바꾸지 않는다.
  - `parseXrefTable(bytes, baseOffset)`: `xref` 키워드 위치부터 `trailer` 직전까지 서브섹션을 읽어 객체 번호→오프셋 맵을 만든다.
  - `parseTrailerTokens(bytes)`: 트레일러 사전을 토큰화한다.
  - 기존 `parseChunkXref`: 위 둘을 호출하도록 바꾼다.
- 새 파일에 스트리밍 reader를 둔다.

```ts
export type ClassicXrefInfo = {
  offsets: Map<number, number>;   // 사용 중 객체만
  sortedOffsets: number[];
  size: number;                    // 트레일러 /Size
  xrefStart: number;
  rootNum: number;
  infoNum: number | undefined;
};
export const readClassicXrefStreaming = async (handle: fs.FileHandle): Promise<ClassicXrefInfo>;
```

- 파일 끝 64KiB를 읽어 `startxref`를 찾고, `[xrefStart, fileSize)`를 읽어 위 두 함수를 호출한다.
- 테스트: `packages/pdf-renderer/src/document-pdf/merge-pdfs.test.ts`(기존)는 수정 없이 통과해야 한다. 새 테스트 `classic-xref-reader.test.ts`에서 같은 pdf-lib 파일을 `parseChunkXref`와 `readClassicXrefStreaming`으로 각각 읽어 결과가 같은지 확인한다.

**A2. PDF 객체 트리 파서** — `packages/pdf-renderer/src/document-pdf/pdfx4/pdf-object-tree.ts`(신규)

- 기존 `tokenizePdfObjectBody`(`xref-tokenizer.ts:140`)의 토큰을 중첩 사전·배열 트리로 바꾼다. 기존 파서는 평면 토큰이라 중첩 사전의 키를 잘못 연결할 수 있다.

```ts
export type PdfValue =
  | { kind: 'name'; value: string }
  | { kind: 'num'; value: number }
  | { kind: 'bool'; value: boolean }
  | { kind: 'string'; value: Buffer }
  | { kind: 'ref'; target: number; gen: number }
  | { kind: 'array'; items: PdfValue[] }
  | { kind: 'dict'; entries: Map<string, PdfValue> };
export const parseTokensToObject = (tokens: PdfToken[], startIndex: number): { value: PdfValue; nextIndex: number } | null;
```

- 테스트 `pdf-object-tree.test.ts`: 빈 사전·배열, 2단계 중첩 사전에서 같은 키 이름이 안쪽과 바깥에 있을 때, `R` 참조, 문자열 안의 `<<` 텍스트, 잘못된 입력에 `null`.

**A3. ICC 검사·MD5·문자열 인코딩** — `pdfx4/icc-profile.ts`, `pdfx4/pdf-strings.ts`(신규)

- §3.9, §3.7의 함수.
- 테스트 `icc-profile.test.ts`: 저장소의 실제 프로파일(경로는 테스트 안에서 계산)로 `prtr`·`CMYK` 통과, `_gr.icc`는 실패, 128바이트 미만은 실패, 시그니처 불일치 실패.
- 테스트 `pdf-strings.test.ts`: ASCII는 리터럴, 한글은 UTF-16BE hex, 괄호·백슬래시 이스케이프.

**A4. XMP 빌더** — `pdfx4/xmp-metadata.ts`(신규)

- §3.8의 함수.
- 테스트 `xmp-metadata.test.ts`:
  - 첫 줄과 마지막 줄의 처리 명령
  - `bytes=`가 없다
  - 필수 속성이 모두 있고 값이 비어 있지 않다
  - 제목에 `& < > " '`를 넣으면 이스케이프된다
  - `pdfx:` 네임스페이스가 없다
  - `documentKey`가 같으면 DocumentID가 같고 다르면 다르다
  - `pdfx4/` 내 다른 속성이 없다

**A5. 스탬프** — `pdfx4/stamp-pdfx4.ts`(신규)

- §3.5의 함수.
- 카탈로그를 읽을 때 `parseTokensToObject`를 쓴다.
- 테스트 `stamp-pdfx4.test.ts`(입력은 pdf-lib으로 만든 작은 PDF):
  - 스탬프 뒤 `pdf-lib`의 `PDFDocument.load`가 성공하고 면 수가 같다
  - 모든 콘텐츠 스트림 바이트가 입력과 같다(복사된 객체는 바이트 동일)
  - 카탈로그에 `/OutputIntents`·`/Metadata`·`/Pages`가 있고 다른 키는 없다
  - 트레일러에 `/ID` 두 값이 같고 32자리 hex다
  - 기존 Info 번호가 free 엔트리다
  - 메타데이터 스트림에 `/Filter`가 없다
  - 입력에 `/Prev`가 있으면 실패한다
  - xref 스트림 입력은 실패한다
  - 10MB 크기의 더미 스트림이 포함된 입력에서도 복사된 바이트가 동일하다
- 테스트 입력은 병합 산출물 형태도 포함한다(`mergePdfs`로 두 청크를 합친 파일).

**A6. 검증 규칙** — `pdfx4/rules.ts`(신규)

- §3.11 표의 규칙을 순수 함수로 구현한다.
- 테스트 `rules.test.ts`: 각 규칙마다 통과하는 입력과 실패하는 입력을 하나씩 둔다.

**A7. 스니펫 린트** — `pdfx4/lint-pdf-doc.ts`(신규)

- pdf-lib 객체를 순회해 규칙 입력으로 변환하고 규칙을 적용한다.
- 테스트 `lint-pdf-doc.test.ts`:
  - pdf-lib 표준 폰트(임베드되지 않음)를 넣으면 R-FONT-EMBED 위반
  - `rgb()`로 그리면 위반
  - `cmyk()`로 그리면 통과
  - 임베드 폰트(테스트 폰트 파일)는 통과
- 테스트용 폰트: 저장소에 있는 TTF를 쓴다. 없으면 WU 시작 시 사용자에게 확인한다.

**A8. 최종 검증기** — `pdfx4/validate-pdfx4.ts`(신규)

- §3.12.
- 테스트 `validate-pdfx4.test.ts`:
  - 스탬프를 거친 pdf-lib 산출물은 `passed: true`
  - 링크 주석이 있는 파일은 위반(R-ANNOT)
  - TrimBox가 없는 파일은 위반
  - OutputIntent를 지운 파일은 위반
  - Info의 Trapped를 `/True`로 바꾸면 위반(V-INFO)
  - 문자열 안에 `rg`라는 텍스트가 있어도 위반하지 않는다
  - 주석 안의 `rg`도 위반하지 않는다

**A9. 렌더러 글리프 검사·TrimBox·링크 생략** — `render-pdf.ts`

- `RenderPdfOptions`(53–70)에 `pdfx?: Pdfx4Options`를 추가한다.
- 박스 설정(920–933): `pdfx`가 있고 `!hasBleed && !hasPrintMarks`이면 `page.setTrimBox(0, 0, mediaBoxW, mediaBoxH)`를 실행한다.
- `applyPdfLinkAnnotations` 호출(1003–1004, 1028–1029)을 `pdfx`가 없을 때만 실행한다. 생략 시 로그를 남긴다.
- 글리프 검사:
  - `embedFonts`(115–125)에서 FontEntry마다 fontkit 글꼴 객체를 하나 만든다(`fontkit.createSync(buffer)`). `embedFonts`의 반환값에 `Map<PDFFont, fontkit 글꼴 객체>`를 추가한다.
  - `drawTextFrameChars`(135–263)의 글자 루프에서 `resolveFont` 호출(152행) 뒤에 검사를 넣는다. 검사는 실제로 선택된 폰트(`resolveFont`가 돌려준 `PDFFont`)를 기준으로 한다. 요청한 글꼴이 없어서 다른 폰트로 대체된 경우에도 정확하다. 폰트에 글자가 없으면(`hasGlyphForCodePoint`가 false) 보이지 않는 문자는 그리지 않고 건너뛴다. 보이지 않는 문자는 공백·제어·서식 문자, 폭 없는 공백(U+200B–U+200D), 이형 선택자(U+FE00–U+FE0F)다. 나머지는 `missingGlyphPolicy`에 따라 처리한다.
  - 오류 메시지: `Pdfx4: glyph missing in font "<family>" for U+<XXXX>`.
- `pdfx`가 없으면 이 세 변경은 아무 동작도 하지 않는다.
- 테스트 `render-pdf.test.ts`(기존)는 수정 없이 통과해야 한다.

**A10. 렌더러 통합** — `render-pdf.ts`, `generate-document-pdf.ts`, `book-pdf/generate-book-pdf.ts`

- 최종 경로가 정해진 뒤(1012–1037) `pdfx`가 있으면 스탬프와 검증을 실행한다.

```ts
if (pdfx !== undefined) {
  const stampedPath = path.join(outputDir, `step4-final-pdfx4-${randomUUID()}.pdf`);
  await stampPdfx4({ inputPath: outputPath, outputPath: stampedPath, … });
  if (pdfx.validateOutput !== false) {
    const report = await validatePdfx4(stampedPath);
    if (!report.passed) throw new Error(`Pdfx4Validation: ${report.violations.map((v) => `${v.ruleId}: ${v.message}`).join('; ')}`);
  }
  await unlink(outputPath);
  return { finalPdfPath: stampedPath };
}
```

- `DocumentPdfInput`(`generate-document-pdf.ts:27-33`)와 `GenerateBookPdfInput`(`generate-book-pdf.ts:62-70`)에 `pdfx?`를 추가하고 `renderPdf`로 전달한다.
- 테스트 `render-pdf-pdfx4.test.ts`:
  - bleed 0 문서를 X-4 모드로 렌더하면 모든 면에 TrimBox가 있다
  - 같은 문서를 X-4 없이 렌더하면 TrimBox가 없다(기존 동작)
  - 링크 주석을 넣어도 X-4 모드에서는 `/Annots`가 없다
  - 목차는 X-4 모드에서도 남는다
  - 폰트에 없는 글자를 넣으면 `'error'`에서는 Error, `'skip'`에서는 성공
  - 산출물이 `validatePdfx4`를 통과한다
  - 두 청크 이상(청크 크기를 1로 지정)일 때도 통과한다

**A11. 프리셋·로더·공개 API** — `pdfx4/output-intent-presets.ts`, `pdfx4/index.ts`, `document-pdf/index.ts`

- §3.4의 상수. ID 목록은 `PDFX4_OUTPUT_INTENT_PRESET_IDS = [...] as const`로 정의하고 타입 `Pdfx4OutputIntentPresetId`를 거기서 추론한다. 이 패키지는 zod를 의존하지 않으므로 Zod 스키마는 만들지 않는다.
- `loadPdfx4OutputIntent`: 파일을 읽고 §3.3의 규칙과 ICC 검사를 적용한다.
- 테스트 `output-intent-presets.test.ts`: 각 프리셋의 식별자가 §3.4와 같다. 등록된 프리셋에는 `RegistryName`이 있고 미등록에는 `Info`가 있다.

### Phase B — 이미지 경로

**B1. 변환 명령 분리** — `packages/imaging/src/image/image-to-pdf.ts`

- Ghostscript·ImageMagick 인자를 만드는 순수 함수를 분리한다.

```ts
export const buildGhostscriptPdfx4Args = (options: { outputPath: string; inputPath: string; spotColors: SpotColorPolicy }): string[];
export const buildRasterPdfx4Steps = (options: { inputPath: string; outputPath: string; dpi: number; stripIcc: boolean }): string[][];
```

- `convertImageToPdf`는 `options?.pdfx4`가 있을 때만 이 함수들을 쓴다.
- 테스트 `packages/imaging/src/image/image-to-pdf.test.ts`: 인자 배열에 필요한 플래그가 있고 `/prepress`가 없다. `preserve`에서는 `-dPreserveSeparation=false`가 없다.

**B2. 래스터 ICC 판단** — `packages/imaging/src/image/image-to-pdf.ts`

- §3.10.2의 1·2단계를 구현한다.
- `outputIntentIccMd5`가 없으면 ICC가 있어도 그대로 둔다.
- 테스트: `exec`를 주입받아 호출되는 명령을 확인한다. MD5가 같으면 `+profile icc`가 있고 다르면 없다.

**B3. 스니펫에서 X-4 옵션 전달·린트** — `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts`, `overlay-image.ts`, `render-pdf.ts`

- `imageToPdfSnippet(inputPath, input, options)`의 `options`에 `artwork?: { pdfx4: Pdfx4ArtworkOptions }`를 추가한다.
- `overlayImageOnPdf`의 `OverlayConfig`에 같은 필드를 추가한다.
- `renderPdf`의 `drawImageItems`(436–482)가 `pdfx`가 있을 때 `artwork`를 넘긴다. `outputIntentIccMd5`는 `renderPdf` 시작 때 ICC 바이트로 한 번 계산한다.
- `imageToPdfSnippet`에서 `convertImageToPdf` 뒤·`embedPdf` 전에 린트를 실행한다.
- 테스트 `image-transform-print.test.ts`(기존)는 수정 없이 통과해야 한다.

**B4. 실제 도구 동작 확인 스크립트** — `apps/cts/pdf-gen/scripts/verify-pdfx4-artwork.ts`(신규)

- vitest가 아니라 스크립트로 둔다. Ghostscript·ImageMagick 실행은 환경에 의존하기 때문이다.
- 실행: `pnpm vite-node scripts/verify-pdfx4-artwork.ts <아트워크 파일>`.
- 처리: 입력을 X-4 모드로 변환하고 린트를 돌려 결과를 출력한다.
- 스크립트에 쓸 입력(스크립트가 생성하거나 수동으로 준비):
  - RGB와 특별색을 가진 EPS(이미 검증에 쓴 형식)
  - ICC가 있는 CMYK TIFF, ICC가 없는 TIFF, 투명한 PNG
- 기대 결과:
  - RGB EPS: `k` 연산자만 있고 `rg`가 없다
  - 특별색: `convert`에서 `/Separation`이 없다
  - ICC가 의도와 같은 TIFF: `/DeviceCMYK`
  - ICC가 다른 TIFF: `/ICCBased`
- 결과를 문서 `apps/cts/pdf-gen/docs/pdfx4-artwork-verification.md`(신규)에 기록한다.

**B5. 클리핑 패스 보존 확인** — `packages/pdf-renderer/src/document-pdf/image-transform-print.test.ts`(확장)

- `artwork`를 넘겨도 `W n` 연산자가 CTM 뒤에 그대로 나온다.
- `skipPathExtraction`이 true이면 `W n`이 없다(기존 동작).

### Phase C — 앱 연결

**C1. CTS DB·DTO** — `packages/cts/db`, `packages/cts/dto`, `docs/db-schema.md`

- §3.13.2의 DB·DTO·문서 변경. migration 생성은 §9 승인 뒤에 실행한다.
- 테스트: 기존 `packages/cts/dto/src/output-info/output-info.schema.test.ts`에 경우를 추가한다(`pdfStandard` 기본값, `PDFX4`인데 출력 의도가 없으면 거부).

**C2. CTS API** — `apps/cts/api/src/modules/admin/output-info/output-info.service.ts`

- 두 필드 저장과 검증.
- 테스트: 기존 `output-info.service.test.ts`에 두 필드 저장 경우와 거부 경우를 추가한다.

**C3. CTS worker** — `apps/cts/pdf-gen/src/lib/print-control.ts`, `src/press/press.ts`

- §3.13.2의 worker 변경. `PDFX4_ICC_DIR`가 없으면 기본값으로 `apps/cts/pdf-gen/icc`를 쓴다.
- 테스트: press 테스트에 "PDFX4 설정이면 `generateDocumentPdf`가 `pdfx`를 받는다"는 경우를 추가한다.

**C4. CTS UI** — `apps/cts/layout/src/components/output-info/output-info-dialog.tsx`

- PDF 표준 선택과 출력 의도 선택. `@publix/ui`의 Select를 쓰고 값 대신 라벨을 표시한다(RULES `#select`). 스타일은 `DESIGNS.md`를 따른다.
- UI는 `DESIGNS.md`와 `packages/ui/RULES.md`를 따른다. 구성 요소는 `@publix/ui`에서만 가져온다.

**C5. DTP DTO** — `packages/dtp/dto/src/output-job/output-job.schema.ts`, `preset-resolution.ts`

- §3.13.3. DTO는 프리셋 ID를 문자열로 받는다(`@publix/dtp-dto`가 `@publix/pdf-renderer`를 의존하지 않기 때문).
- 테스트: 기존 DTO 테스트에 경우를 추가한다.

**C6. DTP worker** — `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts`

- §3.13.3.
- 테스트 `output-job-worker.test.ts`(기존 파일에 추가): `pdfx4`가 저장되고, 잘못된 형식은 `BookContentInvalidError`, 알 수 없는 프리셋 ID는 거부.

**C7. 환경변수 문서** — `apps/cts/pdf-gen/.env.example`, `apps/dtp/pdf-gen/.env.example`

- `PDFX4_ICC_DIR` 항목과 프리셋별 파일 이름 주석.

### Phase D — 최종 확인

**D1. 전체 테스트** — 변경한 모든 패키지에서 `pnpm tsc --noEmit`과 `pnpm vitest run`을 실행한다.

**D2. 수동 검증** — 실제 지면·책 한 개를 X-4 모드로 만든다.

- CTS press, DTP BOOK, DTP DOCUMENT 각각 하나.
- `validatePdfx4` 통과, `pdfinfo`·`pdffonts`로 폰트 임베드 확인.
- TIFF 분판 파이프라인을 스탬프 전후 PDF로 각각 실행해 판 픽셀이 같은지 비교한다(§8.1 리스크 R3).

**D3. 외부 preflight(승인 항목 ④)**

- 오픈소스에는 PDF/X-4 검증기가 없다. veraPDF는 PDF/A 전용이다.
- Acrobat Pro의 Preflight에서 PDF/X-4 프로파일로 분석하거나, 라이선스가 있으면 callas pdfToolbox CLI(`pdfToolbox --analyze "<프로파일 경로>/PDFX compliance/PDF-X-4.kfpx" <파일>`)로 검증한다.
- 통과하기 전에는 인쇄소에 납품용 파일을 보내지 않는다.

**D4. 운영 문서 갱신** — `apps/cts/pdf-gen/docs/press-pdf-generation.md`

- PDF/X-4 모드 설명, 프리셋, 환경변수, 알려진 한계(§8)를 추가한다.

---

## 6. 검증 게이트

| 게이트 | 명령 | 통과 조건 |
|---|---|---|
| G1 타입 | 변경한 각 패키지 디렉터리에서 `pnpm tsc --noEmit` | 오류 0 |
| G2 단위 테스트 | `pnpm vitest run <파일>` | 신규·기존 테스트 모두 통과 |
| G3 패키지 테스트 | `packages/pdf-renderer`, `packages/imaging`에서 `pnpm vitest run` | 모두 통과, 커버리지 임계값(80%) 이상 |
| G4 기존 동작 | `merge-pdfs.test.ts`, `render-pdf.test.ts`, `image-transform-print.test.ts` | 수정 없이 통과 |
| G5 앱 연결 | `apps/cts/pdf-gen`, `apps/dtp/pdf-gen`의 타입 검사와 테스트 | 통과 |
| G6 실제 도구 | B4 스크립트 | §B4의 기대 결과대로 |
| G7 실제 산출물 | D2 | 검증기 통과, 판 픽셀 동일 |
| G8 외부 preflight | D3 | 위반 0 |

---

## 7. 파일 변경 목록

신규:

```
packages/pdf-renderer/src/document-pdf/classic-xref-reader.ts
packages/pdf-renderer/src/document-pdf/classic-xref-reader.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/index.ts
packages/pdf-renderer/src/document-pdf/pdfx4/types.ts
packages/pdf-renderer/src/document-pdf/pdfx4/pdf-object-tree.ts
packages/pdf-renderer/src/document-pdf/pdfx4/pdf-object-tree.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/icc-profile.ts
packages/pdf-renderer/src/document-pdf/pdfx4/icc-profile.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/pdf-strings.ts
packages/pdf-renderer/src/document-pdf/pdfx4/pdf-strings.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/xmp-metadata.ts
packages/pdf-renderer/src/document-pdf/pdfx4/xmp-metadata.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/stamp-pdfx4.ts
packages/pdf-renderer/src/document-pdf/pdfx4/stamp-pdfx4.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts
packages/pdf-renderer/src/document-pdf/pdfx4/rules.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/lint-pdf-doc.ts
packages/pdf-renderer/src/document-pdf/pdfx4/lint-pdf-doc.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.ts
packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.test.ts
packages/pdf-renderer/src/document-pdf/pdfx4/output-intent-presets.ts
packages/pdf-renderer/src/document-pdf/pdfx4/output-intent-presets.test.ts
packages/pdf-renderer/src/document-pdf/render-pdf-pdfx4.test.ts
packages/imaging/src/image/image-to-pdf.test.ts
apps/cts/pdf-gen/scripts/verify-pdfx4-artwork.ts
apps/cts/pdf-gen/docs/pdfx4-artwork-verification.md
```

수정:

```
packages/pdf-renderer/src/document-pdf/merge-pdfs.ts
packages/pdf-renderer/src/document-pdf/render-pdf.ts
packages/pdf-renderer/src/document-pdf/generate-document-pdf.ts
packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts
packages/pdf-renderer/src/document-pdf/overlay-image.ts
packages/pdf-renderer/src/document-pdf/index.ts
packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts
packages/imaging/src/image/image-to-pdf.ts
packages/cts/db/prisma/schema.prisma
docs/db-schema.md
packages/cts/dto/src/output-info/output-info.schema.ts
packages/cts/dto/src/output-info/output-info.response.ts
apps/cts/api/src/modules/admin/output-info/output-info.service.ts
apps/cts/pdf-gen/src/lib/print-control.ts
apps/cts/pdf-gen/src/press/press.ts
apps/cts/pdf-gen/.env.example
apps/cts/pdf-gen/docs/press-pdf-generation.md
apps/cts/layout/src/components/output-info/output-info-dialog.tsx
packages/dtp/dto/src/output-job/output-job.schema.ts
packages/dtp/dto/src/output-job/preset-resolution.ts
apps/dtp/pdf-gen/src/daemon/output-job-worker.ts
apps/dtp/pdf-gen/.env.example
```

---

## 8. 리스크·한계·미확정 사항

### 8.1 리스크

| ID | 내용 | 대응 |
|---|---|---|
| R1 | 한국 인쇄소의 공개 규격 상당수가 PDF/X-1a:2001을 기준으로 삼고, 투명도를 금지하는 곳도 있다(칼라원: "반드시 병합처리"). PDF/X-4는 최신 RIP을 갖춘 인쇄소만 받는다 | 납품 전에 해당 인쇄소가 PDF/X-4·살아 있는 투명도를 받는지 확인한다. 확인되지 않으면 보내지 않는다 |
| R2 | 래스터 이미지의 색 변환은 현재와 같은 방식이다. 입력 프로파일을 따르는 색관리 변환은 하지 않는다 | 범위 밖(§2.2). ICC가 다른 이미지는 ICCBased로 남아 색이 보존된다 |
| R3 | press PDF에 OutputIntent ICC가 들어가면, 그 PDF를 Ghostscript로 읽는 뒤 단계(TIFF 분판의 Step 1, PC용 PDF 변환, 교정 인쇄)의 색이 바뀔 수 있다 | D2에서 스탬프 전후 판 픽셀을 비교한다. 다르면 원인을 찾을 때까지 PDF/X-4를 TIFF 경로에 적용하지 않는다 |
| R4 | EPS 안의 글자는 글꼴이 없으면 조용히 대체된다 | 현재와 같은 동작이다. B4 문서에 적는다 |
| R5 | 검증기를 매 작업마다 실행하면 시간이 늘어난다 | `validateOutput: false`로 끌 수 있다(성능 측정용). 운영 환경에서는 켠다 |
| R6 | pdf-lib의 `PDFName`은 비정규 문자를 코드 단위로 이스케이프한다. PostScript 이름이 아닌 폰트는 BaseFont가 규칙에 어길 수 있다 | R-FONT-NAME 검사로 잡아낸다 |

### 8.2 설계 시점에 확인하지 못한 사항

- 운영 검증기가 `%PDF-1.7` 헤더의 PDF/X-4 파일을 받아들이는지. 그래서 1.6을 쓴다.
- 규격이 객체 스트림·xref 스트림을 허용하는지. 우리는 클래식 xref만 쓰므로 영향이 없다.
- ICC "동일" 판정의 정확한 규격 방식(Profile ID 필드 기반). v1은 바이트 동일성과 MD5로 판정한다. 바이트가 같으면 프로파일 ID도 같다.
- ImageMagick의 `%[profiles]` 출력 형식. 여러 프로파일이 있을 때의 구분자를 확인하지 않았다. 영숫자가 아닌 문자로 나누는 방식으로 처리한다.
- `-dPreserveOPIComments=false`가 오류 없이 받아들여지는 것은 확인했지만, 실제로 OPI 주석을 제거하는지는 측정하지 않았다.
- `@pdf-lib/fontkit`의 `createSync`와 `hasGlyphForCodePoint` API. 구현 시 타입 검사로 확인한다.

---

### 8.3 검토 뒤 확인한 사실

- 그리기 코드에는 `rgb()`·`grayscale()` 계열 함수가 없다(`packages/pdf-renderer/src`, `packages/imaging/src`의 테스트가 아닌 파일 검색으로 확인). 그래서 검증 규칙 R-OP-RGB는 우리가 그린 내용에서는 위반을 보고하지 않는다.
- `packages/cts/dto/src/output-info/output-info.schema.test.ts`와 `apps/cts/api/src/modules/admin/output-info/output-info.service.test.ts`가 이미 있다. C1·C2의 테스트는 이 파일들에 경우를 추가한다.
- `pdfinfo`·`pdffonts`가 로컬에 있다. D2에서 쓴다.

---

## 9. 승인 필요 항목

1. **CTS `OutputInfo` Prisma migration** — 컬럼 2개 추가.
2. **새 ICC 바이너리 추가** — `ISOcoated_v2_eci.icc`(FOGRA39)와 `JapanColor2001Coated.icc`를 저장소에 넣을지. 넣지 않으면 배포 환경의 `PDFX4_ICC_DIR`에 파일을 둔다.
3. **DTP 운영 빌드** — 소스 변경이 운영 데몬에 반영되려면 `apps/dtp/pdf-gen` 빌드가 필요하다.
4. **첫 납품 전 외부 preflight** — D3.
5. **WAN-IFRA 프로파일 번들 라이선스** — 저장소에 이미 `WAN-IFRAnewspaper26v5.icc`가 있다. 공개 페이지에는 무료 다운로드만 적혀 있고 재배포 허락은 없다. 법적 검토가 필요하다.
6. **A7 테스트용 폰트** — 저장소에 쓸 수 있는 TTF가 없으면 확보 방법을 정해야 한다.
