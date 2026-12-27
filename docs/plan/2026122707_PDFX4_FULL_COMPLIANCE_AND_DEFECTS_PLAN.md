# PDF/X-4 규격 완전 준수 및 전수 결함 수정 패치 작업 계획 (WP-01 \~ WP-20)

* **기준 커밋**: `65b10093d6e54cd1076c7f73e897fd9fe7a8d5c5` (`fix: wire sRGB ICC conversion and fail-fast PDF/X FTP rejection (PR-01~PR-04)`)
* **규격 기준 문서**: `docs/pdf-spec/ISO 15930-7-2010.pdf` (ISO 15930-7:2010(E), PDF/X-4)
* **대상 패키지/앱**:
  * `@publix/pdf-renderer` (`packages/pdf-renderer`)
  * `@publix/imaging` (`packages/imaging`)
  * `@publix/dtp-dto` (`packages/dtp/dto`)
  * `@publix/dtp-pdf-gen` (`apps/dtp/pdf-gen`)
  * `@publix/cts-pdf-gen` (`apps/cts/pdf-gen`)
* **작업 원칙**:
  1. **근본 구현**: 우회·무시·임시 폴백 대신 ISO 15930-7:2010 규격 원문과 런타임 안전성 기준을 정직하게 충족한다.
  2. **원자적 작업 단위(WP)**: 각 WP(Work Package)는 독립적으로 구현·테스트·검증할 수 있는 최소 단위로 분리한다.
  3. **테스트 동반 필수**: 모든 WP는 실패 재현(RED) → 구현(GREEN) → 회귀 검증(typecheck + unit test) 순서로 완료한다.

## 0. 전체 작업 단위(WP) 마스터 인덱스

| WP | Wave | 심각도 | 대상 패키지/앱 | 요약 | 규격 / 근거 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **WP-01** | Wave 1 | High | `@publix/pdf-renderer` | OCG 검증 수정 (`/AS` 전면 금지, `/D /Name` 필수, `/Name` 유일성, `/Order` 전수 포함, JSDoc `§6.24`) | ISO 15930-7 §6.24 |
| **WP-02** | Wave 1 | Medium | `@publix/pdf-renderer` | Catalog `/ViewerPreferences` (`ViewArea`/`ViewClip`/`PrintArea`/`PrintClip`) 검증 추가 | ISO 15930-7 §6.21 |
| **WP-03** | Wave 1 | Medium | `@publix/pdf-renderer` | 투명도 사용 페이지의 페이지 레벨 `/Group << /S /Transparency /CS /DeviceCMYK >>` 발행 및 검증 | ISO 15930-7 §6.20 |
| **WP-04** | Wave 1 | Medium | `@publix/pdf-renderer` | 폰트 딕셔너리(`Widths`/`W`/`DW`) vs 임베디드 폰트(`hmtx`/CFF) 글리프 폭 일치 검증 | ISO 15930-7 §6.5.3 |
| **WP-05** | Wave 1 | Low | `@publix/pdf-renderer` | ISO 세부 공백 마감 (`Metadata /Filter []`, `/Perms`, `Filespec /EF`, `TrapNet`, Pre-separated, `JPXDecode` 정책 정합) | ISO 15930-7 §6.1.2, §6.7, §6.8, §6.9, §6.10.1, §6.15 |
| **WP-06** | Wave 2 | Medium | `@publix/pdf-renderer` | `image-to-pdf-snippet.ts:449` `gsFamily === 'rgb'` 대소문자 불일치 데드코드 수정 | 코드 버그 |
| **WP-07** | Wave 2 | Medium | `@publix/pdf-renderer` | `isOpaquePageWithoutTransparency` 재귀화(중첩 Form/Pattern) 및 상속 `/Resources` 지원 | 코드 버그 |
| **WP-08** | Wave 2 | Medium | `@publix/pdf-renderer` | `xmp-metadata.ts` `instanceId` UUID 검증·이스케이프 및 `validate-pdfx4.ts` `xmpMM:InstanceID` 검증 | XMP 무결성 |
| **WP-09** | Wave 2 | Low | `@publix/pdf-renderer` | `validate-helpers.ts:206` 비영(`G > 0`) generation 간접 참조 정상 해석 | 외부 PDF 호환 |
| **WP-10** | Wave 3 | High | `@publix/imaging` | 투명 래스터(`-alpha`/`-background`) 처리 및 `pdfx4`/`pdfx1a` 프로파일 분기 추가 | ISO 15930-1 / 15930-7 |
| **WP-11** | Wave 3 | High | `@publix/imaging` | 비-PDF 레거시 `.ai`·`.ps` 직접 호출 시 Ghostscript 라우팅 / `rejectLegacyAi` 일관화 | 벡터·별색 보존 |
| **WP-12** | Wave 3 | Medium | `@publix/imaging` | 비프로파일 Grayscale `DeviceGray` K-채널 보존 + EXIF `-auto-orient` 적용 | ISO 15930-7 §6.4.2.4 |
| **WP-13** | Wave 3 | Low | `@publix/imaging` | 다중 프레임 TIFF/GIF 경고, 16-bit `-depth 8` 정규화, 커스텀 `srgbIccProfile` 사전 `inspectIccProfile` 검증 | 방어적 정규화 |
| **WP-14** | Wave 3 | Low | `@publix/imaging` | `getStandardSrgbIccProfile()` 방어적 복사본 반환 + `hasIccTag` 4바이트 오프셋 정렬 검사 | 메모리 안전·ICC 정합 |
| **WP-15** | Wave 4 | High | `@publix/pdf-renderer` | `assumeSrgbForUntaggedRgb`·`rejectLegacyAi`를 `Pdfx4Options`/`Pdfx1aOptions` → `render-pdf.ts` → `image-to-pdf-snippet.ts` 전파 | 옵션 단절 해소 |
| **WP-16** | Wave 4 | High | `@publix/dtp-dto`, `@publix/dtp-pdf-gen`, `@publix/cts-pdf-gen` | DTP DTO·`output-job-worker.ts` 및 CTS `print-control.ts`·`press.ts` 전파 + 데드 FTP 로그 정리 | 프로덕션 연결 |
| **WP-17** | Wave 4 | Low | `@publix/dtp-pdf-gen` | `render-pubxbook-cli.ts` `--pdfx4` / `--pdfx1a` CLI 옵션 지원 | CLI 기능 정합 |
| **WP-18** | Wave 5 | Critical / High | `@publix/cts-pdf-gen` | `tiff.ts`·`tiff2.ts` 삭제 후 크기조회 크래시 수정 + `execFile` 전환 + `-dSAFER` + 0바이트 폴백 제거 + `finally` 정리 + ICC 경로 연동 | 런타임 크래시·보안 |
| **WP-19** | Wave 5 | Medium | `@publix/cts-pdf-gen` | `proof.ts` 원본 임시 PDF 누수 수정 (`finally` 정리) | 디스크 누수 |
| **WP-20** | Wave 5 | Medium | `@publix/cts-pdf-gen` | `pdf.ts` UUID 파일명, GS timeout/maxBuffer, FTP 미지원 처리 일관화 + 단위 테스트 신설 | 동시성·안정성 |

## 1. 권장 실행 순서 및 의존성 그래프

1. **Wave 1 (WP-01 \~ WP-05)** 과 **Wave 2 (WP-06 \~ WP-09)** 는 모두 `@publix/pdf-renderer` 내부 작업이며 상호 충돌이 거의 없으므로 번호 순으로 순차 커밋한다.
2. **Wave 3 (WP-10 \~ WP-14)** 은 `@publix/imaging` 내부 작업이다. **WP-15** 전에 완료되어야 한다(`Pdfx4ArtworkOptions` 확장 반영).
3. **Wave 4 (WP-15 → WP-16 → WP-17)** 는 의존 순서대로 진행한다(`pdf-renderer` 타입 확장 → `dtp-dto` 스키마 확장 → `dtp-pdf-gen` 및 `cts-pdf-gen` 연결).
4. **Wave 5 (WP-18 \~ WP-20)** 는 `@publix/cts-pdf-gen`의 `tiff`/`proof`/`pdf` 모듈 작업으로 Wave 1\~4와 독립적으로 진행할 수 있다.

## 2. Wave 1 — ISO 15930-7:2010 규격 위반 직접 해소 (`@publix/pdf-renderer`)

### WP-01 \[High\] — ISO 15930-7 §6.24 OCG 검증 규격 일치화

#### 문제 근거

* **규격 원문 (`docs/pdf-spec/ISO 15930-7-2010.pdf`, Clause 6.24, p. 19–20)**:
  * *"Each optional content configuration dictionary in a PDF/X-4 file (including the default configuration dictionary D) shall contain a Name entry whose value is unique among all optional content configuration dictionaries in the file."*
  * *"If the Order key is present and non-empty in an optional content configuration dictionary, it shall contain references to all optional content groups listed in the OCGs array."*
  * *"The AS key shall not appear in any optional content configuration dictionary."*
* **현재 코드 (`packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts:4074-4209`)**:
  * L4079: `if (!config.isDefault && (config.name === undefined || config.name.trim().length === 0))` → `/D`의 `/Name` 필수 조건 누락.
  * L4141–4153: `if (ev.event !== 'Print' && ev.event !== 'Export')` → `/AS` 키를 조건부 허용(규격은 `/AS` 전면 금지).
  * `/D`와 `/Configs` 전체에 걸친 `/Name` 고유성 검증 없음.
  * 비어있지 않은 `/Order` 배열이 `allOcgRefKeys` 전체를 포함하는지 검증 없음.
  * L4157 JSDoc: `§6.16`으로 오기(실제는 `§6.24`).

#### 수정 대상 파일

1. `packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts` (`OcConfigInfo`, `validateSingleOcConfig`, `evaluateOcProperties`)
2. `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts` (`OCProperties` 파싱부 — `hasAsKey: boolean`, `hasOrderKey: boolean`, `orderArrayLength: number` 전달 확인)
3. `packages/pdf-renderer/src/document-pdf/pdfx4/rules.test.ts` (기존 `/AS` 허용 테스트 수정 및 신규 테스트 추가)

#### 세부 구현 지시

1. `OcConfigInfo` 타입에 다음 필드를 확보한다(이미 있는 필드는 재사용):
   * `hasAsKey?: boolean` (OCCD 딕셔너리에 `/AS` 키가 존재하면 배열이 비어있더라도 `true`)
   * `orderEntryCount?: number` (`/Order` 배열이 존재할 때 원본 배열 길이 — `orderEntryCount > 0`이면 non-empty)
   * `orderRefs?: ReadonlyArray<string>` (`/Order` 중첩 배열을 재귀 순회해 추출한 모든 OCG ref 키)
2. `pdf-resource-walker.ts`의 `OCProperties` 수집 함수에서:
   * 각 OCCD(`/D`, `/Configs[i]`)에 대해 `dict.entries.has('AS')`로 `hasAsKey`를 설정한다.
   * `/Order` 배열이 존재하면 원본 길이(`orderArray.items.length`)를 `orderEntryCount`에 기록하고, 중첩 배열 내부의 문자열 라벨은 무시하되 모든 `ref` 항목을 재귀 추출해 `orderRefs`에 넣는다.
3. `rules.ts`의 `validateSingleOcConfig`를 아래와 같이 수정한다:
   * **규칙 1 (`/Name` 필수)**: `if (!config.isDefault && ...)` 조건에서 `!config.isDefault &&`를 제거한다. `/D`와 `/Configs[i]` 모두 `config.name === undefined || config.name.trim().length === 0`이면 `R-OCG-CONFIG` 위반을 추가한다.
   * **규칙 2 (`/Name` 유일성)**: `evaluateOcProperties`에서 `seenConfigNames = new Set<string>()`을 유지하고, `/D` 및 각 `/Configs[i]`의 `config.name`을 비교(정확한 문자열 일치)해 중복 시 `R-OCG-CONFIG` 위반(`Duplicate OCProperties configuration /Name "${config.name}"`)을 추가한다.
   * **규칙 3 (`/AS` 전면 금지)**: L4141–4153의 `/Print`/`/Export` 예외를 삭제한다. `config.hasAsKey === true || (config.asEvents !== undefined && config.asEvents.length > 0)`이면 무조건 `R-OCG-CONFIG` 위반(`OCProperties configuration dictionary must not contain /AS (ISO 15930-7 §6.24)`)을 추가한다.
   * **규칙 4 (비어있지 않은 `/Order` 전수 포함)**: `(config.orderEntryCount ?? (config.orderRefs?.length ?? 0)) > 0`이면 `const orderSet = new Set(config.orderRefs ?? [])`를 만들고, `allOcgRefKeys`의 모든 `refKey`가 `orderSet.has(refKey)`인지 검사한다. 누락된 OCG마다 `R-OCG-CONFIG` 위반을 추가한다.
   * **JSDoc 정정**: L4157의 `§6.16`을 `§6.24`로 수정한다.

#### 테스트 케이스 (`rules.test.ts` & `validate-pdfx4.test.ts`)

* `/D`에 `/Name`이 누락된 경우 → `R-OCG-CONFIG` 실패.
* `/D`와 `/Configs[0]`의 `/Name`이 동일한 경우 → `R-OCG-CONFIG` 실패.
* `/D`에 `/AS [<< /Event /Print ... >>]` 또는 빈 `/AS []`가 있는 경우 → `R-OCG-CONFIG` 실패.
* `/OCGs`에 OCG 2개가 있는데 `/Order`가 1개만 포함한 경우 → `R-OCG-CONFIG` 실패; `/Order`가 생략되거나 빈 배열 `[]`인 경우 → 통과; 중첩 `/Order [10 0 R [(Sub) 11 0 R]]`로 2개 모두 포함한 경우 → 통과.

---

### WP-02 \[Medium\] — ISO 15930-7 §6.21 `ViewerPreferences` 검증 추가

#### 문제 근거

* **규격 원문 (`ISO 15930-7:2010`, Clause 6.21, p. 19)**:
  * *"If the ViewerPreferences dictionary of a PDF/X-4 file contains any of the keys ViewArea, ViewClip, PrintArea, or PrintClip, their values shall be either MediaBox or BleedBox. BleedBox shall only be used if a BleedBox is present on all pages in the file."*
* **현재 코드**: `packages/pdf-renderer/src/document-pdf/pdfx/stamp-helpers.ts:215`가 `ViewerPreferences`를 `SAFE_PRESERVED_CATALOG_KEYS`로 그대로 복사하지만, `validate-pdfx4.ts`와 `pdf-resource-walker.ts` 어디에서도 검증하지 않는다.

#### 수정 대상 파일

1. `packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts` (`evaluateViewerPreferences` 순수 함수 추가)
2. `packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.ts` (Catalog `/ViewerPreferences` 조회 및 모든 페이지 `BleedBox` 존재 여부 전달)
3. `packages/pdf-renderer/src/document-pdf/pdfx4/rules.test.ts` 및 `validate-pdfx4.test.ts`

#### 세부 구현 지시

1. `rules.ts`에 `VIEWER_PREF_BOX_KEYS = ['ViewArea', 'ViewClip', 'PrintArea', 'PrintClip'] as const`를 정의하고 `evaluateViewerPreferences(prefs: Readonly<Record<string, string | undefined>>, allPagesHaveBleedBox: boolean, location = 'Catalog/ViewerPreferences'): RuleViolation[]`를 구현한다:
   * 각 키에 대해 값이 `undefined`면 통과.
   * 값이 `'MediaBox'`면 통과.
   * 값이 `'BleedBox'`이면 `allPagesHaveBleedBox === true`일 때만 통과, `false`면 `R-VIEWER-PREFS` 위반(`ViewerPreferences /${key} is /BleedBox but not all pages define a BleedBox (ISO 15930-7 §6.21)`).
   * 그 외 모든 값(`/CropBox`, `/TrimBox`, `/ArtBox` 등 또는 Name이 아닌 타입)이면 `R-VIEWER-PREFS` 위반.
2. `validate-helpers.ts`의 `validateBoxes`가 반환값으로 `{ allPagesHaveBleedBox: boolean }`를 리턴하도록 확장하거나(페이지 순회 시 `hasBleedBox`를 함께 집계), `validate-pdfx4.ts`에서 `Catalog /ViewerPreferences`를 해석해 `evaluateViewerPreferences`를 호출한다.
   * `/ViewerPreferences`가 존재하지만 딕셔너리가 아닌 경우에도 `R-VIEWER-PREFS` 위반을 보고한다.
   * 키 값이 `RuleNode.kind !== 'name'`인 경우도 비규격으로 처리한다.

#### 테스트 케이스

* `ViewerPreferences` 미존재 → 통과.
* `PrintArea: /MediaBox` → 통과.
* `PrintArea: /BleedBox` + 모든 페이지에 `BleedBox` 존재 → 통과.
* `PrintArea: /BleedBox` + 일부 페이지에 `BleedBox` 누락 → `R-VIEWER-PREFS` 실패.
* `ViewArea: /CropBox`, `ViewClip: /TrimBox`, `PrintClip: /ArtBox` → 각각 `R-VIEWER-PREFS` 실패.

---

### WP-03 \[Medium\] — ISO 15930-7 §6.20 투명도 사용 페이지의 페이지 레벨 `/Group /CS` 발행 및 검증

#### 문제 근거

* **규격 원문 (`ISO 15930-7:2010`, Clause 6.20, p. 18–19 & PDF Reference 1.6 §7.3.6)**:
  * 투명도를 사용하는 페이지는 예측 가능한 CMYK 블렌딩을 위해 페이지 딕셔너리에 투명도 그룹(`/Group << /Type /Group /S /Transparency /CS /DeviceCMYK >>`)을 명시해야 하며, `/Group`의 `/CS`는 Clause 6.4.3에 부합해야 한다.
* **현재 코드**:
  * `packages/pdf-renderer/src/document-pdf/render-pdf.ts`: `buildOpacityGraphicsStateOperator` 등으로 `/ca`/`/CA < 1` ExtGState를 생성하지만 페이지 노드에 `/Group`을 설정하지 않는다.
  * `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts:3611-3612, 5244-5251`: `/Group`이 이미 있을 때만 검사하며, `/Group`에 `/CS`가 없거나(`csNode === undefined`) 투명도 페이지에 `/Group`이 아예 없어도 통과한다.

#### 수정 대상 파일

1. `packages/pdf-renderer/src/document-pdf/render-pdf.ts`
2. `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts`
3. `packages/pdf-renderer/src/document-pdf/render-pdf.test.ts` 및 `packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.test.ts`

#### 세부 구현 지시

1. **`render-pdf.ts` (생성 측)**:
   * 페이지 단위 렌더링 컨텍스트에서 해당 페이지에 투명도 요소가 그려졌는지 추적한다(`pageUsesTransparency: boolean` — 불투명도 `< 1` ExtGState 생성, 비-Normal blend mode, 투명 Form XObject/이미지 `/Group` 또는 `/SMask` 임베딩 시 `true`).
   * `x4ctx !== undefined && x4ctx.profile === 'pdfx4'`이고 `pageUsesTransparency === true`일 때, 해당 `page.node`에 `/Group`이 없으면 다음 딕셔너리를 설정한다:

     ```ts
     const groupDict = pdfDoc.context.obj({
       Type: PDFName.of('Group'),
       S: PDFName.of('Transparency'),
       CS: PDFName.of('DeviceCMYK'),
     });
     page.node.set(PDFName.of('Group'), groupDict);
     ```
   * `x4ctx === undefined`(비-PDF/X 일반 출력) 또는 `pdfx1a`(투명도 평탄화 대상)에서는 기존 출력을 변경하지 않는다.
2. **`pdf-resource-walker.ts` (검증 측)**:
   * 페이지 순회 중 해당 페이지(또는 하위 Form XObject/Pattern/ExtGState/Image XObject)에서 투명도 사용 여부를 추적한다(`pageHasTransparency`: `ca < 1`, `CA < 1`, `BM`이 `/Normal`·`/Compatible` 외, `SMask`가 `/None` 외, Image `/SMask`, Form `/Group /S /Transparency`).
   * `processGroupDict` (`L3568-3615`)에서 페이지 레벨 `/Group`에 `/S /Transparency`가 있으면서 `/CS`가 누락된 경우 `R-GROUP` 위반을 기록한다(Form XObject `/Group`은 부모 그룹 색공간 상속이 PDF 1.6에서 허용되므로 `isPageGroup: boolean` 파라미터로 구분한다).
   * `walkPdfDocument`에서 `profile === 'pdfx4'`이고 `pageHasTransparency === true`인데 페이지에 `/Group`이 없으면 `R-GROUP` 위반(`Page uses transparency without a page-level /Group /CS blending colour space`)을 기록한다.

#### 테스트 케이스

* `renderPdf` PDF/X-4 모드에서 `opacity: 0.5` 도형 포함 페이지 생성 → 결과 페이지 딕셔너리에 `/Group << /Type /Group /S /Transparency /CS /DeviceCMYK >>` 존재 및 `validatePdfx4` 통과.
* 불투명 페이지만 있는 경우 → `/Group` 미부착(불필요한 오버헤드 없음) 및 `validatePdfx4` 통과.
* 수동으로 `/Group`을 제거한 투명 PDF/X-4 파일 → `validatePdfx4`에서 `R-GROUP` 실패.
* `/Group << /S /Transparency >>` (`/CS` 누락) 페이지 → `validatePdfx4`에서 `R-GROUP` 실패.

---

### WP-04 \[Medium\] — ISO 15930-7 §6.5.3 폰트 딕셔너리 vs 임베디드 폰트 글리프 폭 교차 검증

#### 문제 근거

* **규격 원문 (`ISO 15930-7:2010`, Clause 6.5.3, p. 12)**:
  * *"For all fonts used in a PDF/X-4 file, the glyph width information in the font dictionary and in the embedded font program shall be consistent."*
* **현재 코드**: `packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts`에 SFNT(`head`/`maxp`/`cmap`/`loca`/`glyf`) 및 CFF 파서가 이미 구현되어 있으나, `hmtx` / CFF 글리프 폭과 PDF 폰트 딕셔너리의 `Widths` / `W` / `DW` 간 교차 검증은 미구현이다.

#### 수정 대상 파일

1. `packages/pdf-renderer/src/document-pdf/pdfx4/font-widths.ts` (신규 순수 모듈 — SFNT `hmtx` 및 CFF width 추출 + PDF `Widths`/`W`/`DW` 파싱·비교)
2. `packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts` (또는 `pdf-resource-walker.ts`의 폰트 검증 단계에서 호출)
3. `packages/pdf-renderer/src/document-pdf/pdfx4/font-widths.test.ts` (신규 단위 테스트)

#### 세부 구현 지시

1. **SFNT(TrueType / OpenType-glyf / OpenType-CFF) `hmtx` 파싱 (`extractSfntGlyphWidths(fontBytes: Uint8Array)`)**:
   * `head` 테이블에서 `unitsPerEm` (offset 18, uint16 BE; 0이면 실패), `hhea` 테이블에서 `numberOfHMetrics` (offset 34, uint16 BE), `maxp` 테이블에서 `numGlyphs` (offset 4, uint16 BE)를 읽는다.
   * `hmtx` 테이블에서 GID `0..numberOfHMetrics-1`은 4바이트 레코드(`advanceWidth: uint16 BE`, `lsb: int16 BE`), `numberOfHMetrics..numGlyphs-1`은 마지막 `advanceWidth`를 상속한다.
   * PDF 1000-unit 스케일 변환: `pdfWidth = (advanceWidth * 1000) / unitsPerEm`.
2. **Standalone CFF (`FontFile3 /CIDFontType0C` / `/Type1C`) 폭 추출 (`extractCffGlyphWidths(cffBytes: Uint8Array)`)**:
   * CFF Top DICT / Private DICT에서 `defaultWidthX`, `nominalWidthX`, `FontMatrix`(기본 `[0.001 0 0 0.001 0 0]`)를 읽고, `CharStrings` INDEX의 각 글리프 프로그램 선두 optional width 피연산자를 파싱한다(Type 2 CharString 규격: 첫 연산자의 스택 인자 개수가 홀수/짝수 규칙에 따라 선두 숫자가 width 델타).
3. **PDF 폰트 딕셔너리 폭 대조 (`evaluateFontGlyphWidths`)**:
   * **비교 대상**: 실제로 해당 폰트에서 텍스트 렌더링 연산자(`Tj`/`TJ`/`'`/`"`, `Tr !== 3`)로 사용된 코드/GID 집합(이미 `pdf-resource-walker.ts`가 수집 중인 사용 글리프 목록 재사용).
   * **Simple Font (`Type1` / `TrueType`)**: `FirstChar`, `LastChar`, `Widths` 배열(범위 밖은 `FontDescriptor /MissingWidth`, 기본 0)에서 코드의 선언 폭을 얻고, 인코딩→GID 매핑으로 임베디드 폰트 폭과 비교.
   * **CIDFont (`CIDFontType0` / `CIDFontType2`)**: `DW`(기본 1000)와 `W` 배열(`[c [w1 w2 ...]]` 및 `[cFirst cLast w]` 두 형식 모두 지원)에서 CID의 선언 폭을 얻고, `CIDToGIDMap`(Identity 또는 스트림)으로 GID 폭과 비교.
   * **허용 오차**: 반올림 오차를 고려해 `Math.abs(declaredWidth - embeddedWidth) > 2` (ISO 15930-7/PDF/A 관행: 1\~2/1000 em)이면 `R-FONT-WIDTH` 위반 보고.
   * **제외 대상**: `Type3` 폰트(별도 `CharProcs` `d0`/`d1` 메트릭) 및 `Tr=3` 비표시 텍스트 전용 폰트.

#### 테스트 케이스 (`font-widths.test.ts`)

* 정상 `pdf-lib` + `fontkit` 임베디드 TrueType/CIDFont → `R-FONT-WIDTH` 0건.
* `Widths` 또는 `W` 배열의 특정 글리프 폭을 실제 `hmtx` 대비 +50 변조 → `R-FONT-WIDTH` 위반 탐지.
* `DW` 기본값과 임베디드 폭 불일치 → `R-FONT-WIDTH` 위반 탐지.
* `hmtx`의 `numberOfHMetrics < numGlyphs` 단축 테이블(고정폭 꼬리) 정상 처리.

---

### WP-05 \[Low\] — ISO 15930-7 세부 규격 공백 일괄 마감 (6개 소항목)

각 소항목을 단일 PR 내 독립 함수/검증 규칙으로 명확히 분리해 구현한다.

1. **WP-05a (§6.10.1 Metadata `/Filter []`)** — `packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.ts:1262-1268`:
   * 현재: `if (metadataFilterNode !== undefined && !(metadataFilterNode.kind === 'array' && metadataFilterNode.items.length === 0))`
   * 수정: `&& !(...)` 예외 조건을 제거하고, `metadataNode.entries.has('Filter')` 또는 `metadataFilterNode !== undefined`이면 무조건 `V-XMP: Metadata stream must not contain /Filter` 위반 보고.
2. **WP-05b (§6.15 Catalog `/Perms`)** — `packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.ts` + `rules.ts`:
   * `Catalog /Perms`가 존재할 때 딕셔너리 키 중 `'UR'`, `'UR3'` 외의 키(예: `'DocMDP'`)가 있으면 `R-PERMS` 위반 보고.
3. **WP-05c (§6.7 `Filespec /EF`)** — `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts`:
   * `Catalog /Names /EmbeddedFiles` 및 주석/오브젝트 순회 중 `/Type /Filespec` 딕셔너리를 발견하면 `/EF` 키 존재 여부를 검사하고, 누락 시 `R-FILESPEC-EF` 위반 보고.
4. **WP-05d (§6.9 `TrapNet` 세부 제약)** — `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts` & `validate-pdfx4.ts`:
   * `TrapNet` 주석이 1개 이상 발견된 경우:
     * XMP `pdf:Trapped`가 `'True'`가 아니면 `R-TRAPNET` 위반.
     * `TrapNet` 딕셔너리에 `/FontFauxing`이 존재하고 비어있지 않으면 `R-TRAPNET` 위반.
     * `TrapNet /AP /N` (또는 `/PCM`)이 존재하면 `/PCM`이 OutputIntent 색공간(`DeviceCMYK`)과 일치하는지 검증, 불일치 시 `R-TRAPNET` 위반.
5. **WP-05e (§6.1.2 Pre-separated PDF 탐지)** — `packages/pdf-renderer/src/document-pdf/pdf-resource-walker.ts`:
   * 페이지별 사용된 색공간 집합을 기록한다. 문서가 2페이지 이상이고, 모든 페이지가 오직 단일 `Separation` 색판(예: 페이지1=`/Cyan`, 페이지2=`/Magenta`, ...)만 사용하며 서로 다른 색판 이름이 2개 이상인 경우(그리고 `DeviceCMYK` 혼합 페인팅이 없는 경우) `R-PRESEPARATED` 위반 보고.
6. **WP-05f (§6.8 `JPXDecode` 상수·주석·규칙 정합)** — `packages/pdf-renderer/src/document-pdf/pdfx4/rules.ts:459-469, 1465-1468`:
   * `ALLOWED_STREAM_FILTERS`에서 `'JPXDecode'`를 제거하고(또는 `ISO_PDFX4_STREAM_FILTERS`와 `V1_ALLOWED_STREAM_FILTERS`로 명확히 분리), 주석에 \*"ISO 15930-7 §6.8/§6.27 permits JPXDecode, but v1 validator intentionally rejects JPXDecode until §6.27 JPX box parser is implemented"\*를 명시해 상수·구현·테스트(`px4-regressions.test.ts:168-169` vs `rules.test.ts:213`) 간 모순을 제거한다.

## 3. Wave 2 — `@publix/pdf-renderer` 코드 버그 및 엣지케이스 수정

### WP-06 \[Medium\] — `image-to-pdf-snippet.ts:449` 대소문자 불일치 데드코드 수정

#### 문제 근거

* `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts:234-259`의 `classifyGroupColorSpace`는 `'CMYK' | 'Gray' | 'RGB' | 'Lab'`(대문자)를 반환한다.
* L449는 `if (gsFamily === 'rgb')`를 비교해 항상 `false`가 되며, 정규화된 EPS의 RGB 투명도 `/Group /CS` 차단이 전혀 작동하지 않는다.

#### 세부 구현 지시

1. `classifyGroupColorSpace`의 반환 타입을 명시적으로 `'CMYK' | 'Gray' | 'RGB' | 'Lab' | 'Unknown'`으로 지정한다(문자열 리터럴 유니온).
2. L449를 `if (gsFamily === 'RGB')`로 수정한다.
3. 단위 테스트(`image-to-pdf-snippet-rgb.test.ts`)에 `origGroup === undefined`(EPS 경로) + Ghostscript 출력에 `/Group << /S /Transparency /CS /DeviceRGB >>`가 포함된 픽스처를 추가해 `normalized EPS transparency /Group /CS is RGB` 에러가 실제로 throw되는지 검증한다.

---

### WP-07 \[Medium\] — `isOpaquePageWithoutTransparency` 재귀화 및 상속 `/Resources` 지원

#### 문제 근거

* `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts:614-646`는 최상위 페이지의 직접 `/Resources`만 보고 중첩 Form XObject의 `/Resources`, Tiling Pattern(`/PatternType 1`)의 `/Resources`, 부모 `/Pages`로부터 상속된 `/Resources`를 검사하지 않는다.

#### 세부 구현 지시

1. 상속 `/Resources` 조회 헬퍼 `lookupInheritedPageResources(pageNode: PDFDict, context: PDFContext): PDFDict | undefined`를 작성한다(`/Parent` 체인을 `visited` 가드와 함께 올라가며 첫 `/Resources` 딕셔너리 반환).
2. `isResourcesDictOpaque(resources: PDFDict, context: PDFContext, visited: Set<PDFRef>): boolean` 재귀 함수를 구현한다:
   * `ExtGState`: 각 엔트리의 `ca`, `CA`, `BM`, `SMask`를 `context.lookup(...)`으로 간접 참조까지 해석한다. `ca`/`CA`가 `PDFNumber`이고 `asNumber() < 1`이면 `false`; `BM`이 `/Normal`·`/Compatible`(또는 배열 내 모두 `/Normal`/`/Compatible`)이 아니면 `false`; `SMask`가 `/None`이 아니면 `false`; 알 수 없는 타입이면 보수적으로 `false`.
   * `XObject`: 각 엔트리에 대해 `PDFRef`면 `visited` 체크 후 등록. `xobj`가 `PDFStream`이 아니면 `false`. `xobj.dict.get(PDFName.of('SMask')) !== undefined` 또는 `xobj.dict.get(PDFName.of('Group')) !== undefined`이면 `false`. `/Subtype === /Form`이고 자체 `/Resources`가 있으면 `isResourcesDictOpaque(subResources, context, visited)`를 재귀 호출한다.
   * `Pattern`: `resources.lookupMaybe(PDFName.of('Pattern'), PDFDict)`가 있으면 각 엔트리를 `context.lookup`해 `PDFStream`(`/PatternType === 1` 타일링 패턴)의 `/Resources`에 대해 `isResourcesDictOpaque`를 재귀 호출한다.
3. 테스트 케이스(`image-to-pdf-snippet.test.ts` 또는 `image-to-pdf-snippet-rgb.test.ts`):
   * 중첩 Form XObject 내부에 `ca: 0.5` ExtGState가 숨어 있는 PDF → `isOpaquePageWithoutTransparency`가 `false` 반환.
   * Tiling Pattern 내부에 `BM: /Multiply`가 있는 PDF → `false` 반환.
   * `/Parent` `/Pages` 노드에서 상속된 `/Resources`에 투명 ExtGState가 있는 PDF → `false` 반환.
   * 순환 참조 Form XObject가 있는 PDF → 무한 루프 없이 안전하게 종료.
   * 완전 불투명 중첩 Form → `true` 반환.

---

### WP-08 \[Medium\] — `xmp-metadata.ts` `instanceId` 검증 및 `validate-pdfx4.ts` `xmpMM:InstanceID` 검증

#### 문제 근거

* `packages/pdf-renderer/src/document-pdf/pdfx4/xmp-metadata.ts:185`: `input.instanceId`가 `UUID_RE` 검사 및 `escapeXml` 없이 `<xmpMM:InstanceID>uuid:${input.instanceId ?? input.documentId}</xmpMM:InstanceID>`에 직접 보간된다.
* `packages/pdf-renderer/src/document-pdf/pdfx4/validate-pdfx4.ts:856-858`: `xmpMM:DocumentID`만 검사하고 `xmpMM:InstanceID`는 검증하지 않는다.

#### 세부 구현 지시

1. `xmp-metadata.ts:157` 직후에 아래 검증을 추가한다:

   ```ts
   if (input.instanceId !== undefined && !UUID_RE.test(input.instanceId)) {
     throw new Error(`XMP instanceId must be a 36-character UUID: "${input.instanceId}"`);
   }
   ```
2. `validate-pdfx4.ts`의 XMP 파서(`XmpProps`)에 `instanceId?: string` 수집을 추가하고(네임스페이스 `http://ns.adobe.com/xap/1.0/mm/`, 로컬명 `InstanceID`), L858 직후에 `props.instanceId !== undefined`일 때 `uuid:<UUID>` 형식이 아니면 `V-XMP` 위반을 추가한다(PDF/X-4 자체 생성물 및 수정본의 `xmpMM:InstanceID` 무결성 보장).
   * 참고: ISO 15930-7 §6.10.4에서 `xmpMM:InstanceID`는 선택이나, 존재할 때 형식이 손상되었거나 비어 있으면 반드시 위반 처리한다.
3. 테스트 케이스(`px4-regressions.test.ts` 및 `validate-pdfx4.test.ts`):
   * `buildPdfx4XmpMetadata`에 `instanceId: 'bad</xmpMM:InstanceID>'` 전달 → `Error` throw.
   * XMP에 `<xmpMM:InstanceID>not-a-uuid</xmpMM:InstanceID>` 포함 → `validatePdfx4` `V-XMP` 실패.

---

### WP-09 \[Low\] — `validate-helpers.ts:206` 비영(`G > 0`) generation 간접 참조 정상 해석

#### 문제 근거

* `packages/pdf-renderer/src/document-pdf/pdfx/validate-helpers.ts:206`이 `if (gen !== 0) return { kind: 'null', danglingRef: true };`로 고정되어 있어, generation 번호가 1 이상인 합법적 외부 PDF 오브젝트를 dangling null로 오탐한다.

#### 세부 구현 지시

1. `validate-helpers.ts`의 `parseObject(objNum, expectedGen = 0)` 시그니처를 확장하여 `xref.entries.get(objNum)`의 `entry.gen`과 `expectedGen`을 비교한다.
   * `entry === undefined || entry.inUse !== true || entry.gen !== expectedGen`이면 `{ kind: 'null', danglingRef: true }` 반환.
   * 캐시 키는 `gen === 0`일 때 기존 숫자 키(또는 `${objNum}:${gen}` 문자열 키)로 분리한다.
2. `resolveNode`에서 `if (gen !== 0)` 하드코딩을 제거하고 `await parseObject(Number(match[1]), gen)`을 호출한다.
3. 테스트 케이스(`validate-helpers.test.ts` 또는 `validate-pdfx4.test.ts`):
   * `10 2 obj ... endobj`와 xref 엔트리 `0000000123 00002 n`을 참조하는 `10 2 R` → 정상 해석.
   * `10 1 R`(generation 불일치) → `{ kind: 'null', danglingRef: true }`.

## 4. Wave 3 — `@publix/imaging` 색관리·래스터·ICC 결함 수정

### WP-10 \[High\] — 투명 래스터(`-alpha`/`-background`) 처리 및 `pdfx4`/`pdfx1a` 프로파일 분기

#### 문제 근거

* `packages/imaging/src/image/image-to-pdf.ts:335-363`의 `assembleRasterPdfx4Steps`는 RGBA PNG/TIFF/PSD에 대해 `-alpha`/`-background` 지시자가 없고 `pdfx4` vs `pdfx1a` 분기도 없다. PDF/X-1a에서는 투명도가 절대 금지되므로 알파가 남아 `/SMask`가 생성되면 규격 위반이 된다.

#### 세부 구현 지시

1. `Pdfx4ArtworkOptions` (`image-to-pdf.ts`)에 `profile?: 'pdfx4' | 'pdfx1a'`(기본 `'pdfx4'`) 필드를 추가한다.
2. `assembleRasterPdfx4Steps`에 `flattenAlpha: boolean` 파라미터를 추가한다:
   * `profile === 'pdfx1a'`일 때 `flattenAlpha = true` → 입력 파일 직후, 색변환(`-profile`/`-colorspace`) 이전에 `'-background', 'white', '-alpha', 'remove', '-alpha', 'off'`를 삽입한다.
   * `profile === 'pdfx4'`일 때: 알파가 있는 래스터를 PDF/X-4 CMYK PDF로 변환할 때 ImageMagick이 `-profile` 변환과 함께 알파를 정상 보존하거나(`/SMask`), 혹은 명시적으로 평탄화해야 하는지 정책을 명확히 한다. (ImageMagick PDF 코더가 CMYK + Alpha 입력에 대해 생성하는 `/SMask`는 DeviceGray 8-bit로 ISO 15930-7 §6.20에 부합하므로 `pdfx4`는 알파 보존, `pdfx1a`는 `flattenAlpha = true`로 강제 평탄화한다.)
3. `image-to-pdf.test.ts`에 `profile: 'pdfx1a'` 시 `-background white -alpha remove -alpha off` 인자 순서 검증 테스트와 `profile: 'pdfx4'` 시 미포함 테스트를 추가한다.

---

### WP-11 \[High\] — 비-PDF 레거시 `.ai`·`.ps` 직접 호출 시 일관 처리

#### 문제 근거

* `packages/imaging/src/image/image-to-pdf.ts:474-482`: `isGhostscriptArtwork`가 `.eps`, `.pdf`, PDF-호환 `.ai`만 Ghostscript로 라우팅하고, 비-PDF 레거시 `.ai`와 `.ps`를 ImageMagick 래스터화로 폴백한다.

#### 세부 구현 지시

1. `Pdfx4ArtworkOptions`에 `rejectLegacyAi?: boolean` 필드를 추가한다.
2. `isGhostscriptArtwork(inputPath)` 확장:
   * `ext === '.ps'` → `{ isGs: true, isPdfLike: false, isLegacyAi: false }` (PostScript는 벡터이므로 Ghostscript 경로 사용).
   * `ext === '.ai'`이고 `!(await isPdfCompatibleFile(inputPath))` → `{ isGs: true, isPdfLike: false, isLegacyAi: true }`.
3. `convertImageToPdf`에서 `pdfx4 !== undefined && isLegacyAi`:
   * `pdfx4.rejectLegacyAi === true`이면 즉시 `Error('R-ARTWORK-LEGACY-AI: Legacy non-PDF .ai artwork is rejected in PDF/X mode')` throw.
   * `pdfx4.rejectLegacyAi !== true`이면 ImageMagick 래스터화 대신 경고 로그 후 Ghostscript(`buildGhostscriptPdfx4Args`)로 벡터·폰트·별색을 보존하며 변환한다.
4. `image-to-pdf.test.ts`에 `.ps` 및 비-PDF `.ai` (`rejectLegacyAi: true` 거부 vs `false` Ghostscript 라우팅) 단위 테스트를 추가한다.

---

### WP-12 \[Medium\] — 비프로파일 Grayscale K-채널 보존 및 EXIF `-auto-orient` 적용

#### 문제 근거

* `packages/imaging/src/image/image-to-pdf.ts:652, 677-682`: 비프로파일 `Gray`/`GrayScale` 이미지가 `-colorspace CMYK`로 떨어져 흑백 바코드·텍스트가 4색 분판된다(ISO 15930-7 §6.4.2.4는 CMYK OutputIntent에서 `DeviceGray`를 K 채널로 명시적 허용).
* `image-to-pdf.ts:343, 578`: `-auto-orient`가 없어 EXIF 회전 태그(`3`, `6`, `8`)가 있는 JPEG/TIFF가 잘못된 방향으로 렌더된다.

#### 세부 구현 지시

1. `assembleRasterPdfx4Steps`와 비-PDF/X `magick` 분기(L578) 모두 `${safeInputPath}[0]` 직후에 `'-auto-orient'`를 추가한다.
2. `convertImageToPdf`의 비프로파일 분기(L652\~682)에 `else if (/^gray(scale)?$/i.test(colorspaceOutput))` 분기를 추가하고, `assembleRasterPdfx4Steps`에 `preserveGray?: boolean` 옵션을 두어 `preserveGray === true`일 때 `-colorspace CMYK` 대신 `-colorspace Gray`를 출력하도록 한다.
   * 단, 프로파일이 **내장된** Grayscale ICC가 있는 경우에는 기존 ICC 변환 경로(OutputIntent CMYK로 프로파일 변환)를 그대로 유지한다.
3. `image-to-pdf.test.ts`에 비프로파일 `Gray` 입력 → `-colorspace Gray` 유지 테스트 및 `-auto-orient` 인자 위치 테스트를 추가한다.

---

### WP-13 \[Low\] — 다중 프레임 경고, 16-bit `-depth 8` 정규화, 커스텀 `srgbIccProfile` 사전 검증

#### 수정 대상 파일

* `packages/imaging/src/image/image-to-pdf.ts`
* `packages/imaging/src/image/image-to-pdf.test.ts`

#### 세부 구현 지시

1. `assembleRasterPdfx4Steps`의 `tail` 직전에 `'-depth', '8'`을 추가한다(16-bit PNG/TIFF가 구형 RIP 및 PDF/X-1a에서 거부되는 현상 방지).
2. `convertImageToPdf`의 메타 조회(`identify`) 시 프레임 수(`%n`)를 함께 조회하거나 별도 확인하여, 프레임 수 `> 1`이고 확장자가 `.psd`가 아닌 경우(`.tif`, `.tiff`, `.gif` 등) 경고 로그(`Multi-frame raster image detected; only first frame [0] will be embedded`)를 남긴다.
3. `image-to-pdf.ts:654`에서 `pdfx4.srgbIccProfile !== undefined`인 경우 파일 기록 전에 `inspectIccProfile(pdfx4.srgbIccProfile, { allowNewerVersion: true })`를 호출하여 유효하지 않거나 `colorSpace !== 'RGB '`이면 즉시 명확한 에러를 throw한다.

---

### WP-14 \[Low\] — `srgb-profile.ts` 불변 복사본 반환 및 `hasIccTag` 4바이트 정렬 검사

#### 수정 대상 파일

1. `packages/imaging/src/icc/srgb-profile.ts:142-143, 193-194`
2. `packages/imaging/src/color/icc-profile.ts:439-459`
3. `packages/imaging/src/image/image-to-pdf.test.ts` 및 `packages/imaging/src/color/icc-profile.test.ts`

#### 세부 구현 지시

1. `srgb-profile.ts`의 `getStandardSrgbIccProfile()`에서 캐시 hit 시 `return Buffer.from(cachedSrgbProfile);`, 최초 생성 시에도 `cachedSrgbProfile = buf; return Buffer.from(buf);`를 반환해 호출자 변이로부터 프로세스 전역 캐시를 격리한다.
2. `icc-profile.ts:456`의 `hasIccTag` 조건에 `offset % 4 === 0`을 추가해 `inspectIccProfile`(L271)의 4바이트 정렬 규칙과 일치시킨다.
3. 테스트 추가:
   * `const a = getStandardSrgbIccProfile(); a[0] = 0xff; expect(getStandardSrgbIccProfile()[0]).not.toBe(0xff);`
   * 4바이트 비정렬 오프셋을 가진 `A2B1` 태그 버퍼 → `hasIccTag(buf, 'A2B1') === false`.

## 5. Wave 4 — 프로덕션 파이프라인 옵션 전파 (`pdf-renderer`, `dtp-dto`, `dtp-pdf-gen`, `cts-pdf-gen`)

### WP-15 \[High\] — `assumeSrgbForUntaggedRgb`·`rejectLegacyAi`를 `Pdfx4Options`/`Pdfx1aOptions` 체인에 연결

#### 문제 근거

* PR-01(`assumeSrgbForUntaggedRgb`)과 PR-03(`rejectLegacyAi`)이 하위 함수에만 구현되어 있고 `Pdfx4Options`, `Pdfx1aOptions`, `render-pdf.ts`에 연결되지 않아 CTS·DTP 어디에서도 활성화되지 않는다.

#### 수정 대상 파일

1. `packages/pdf-renderer/src/document-pdf/pdfx4/types.ts` (`Pdfx4Options`)
2. `packages/pdf-renderer/src/document-pdf/pdfx1a/types.ts` (`Pdfx1aOptions`)
3. `packages/pdf-renderer/src/document-pdf/render-pdf.ts` (내부 `x4ctx` 및 `imageToPdfSnippet` 호출부)
4. `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts` (`convertImageToPdf` 호출 시 `profile`, `assumeSrgbForUntaggedRgb`, `rejectLegacyAi` 전달)
5. 관련 단위 테스트 (`render-pdf.test.ts`, `image-to-pdf-snippet-rgb.test.ts`)

#### 세부 구현 지시

1. `Pdfx4Options`와 `Pdfx1aOptions`에 아래 두 선택 필드를 추가한다:

   ```ts
   /** Assign standard IEC 61966-2.1 sRGB ICC profile to untagged RGB rasters before CMYK conversion. Defaults to `true`. */
   assumeSrgbForUntaggedRgb?: boolean;
   /** Reject non-PDF legacy Adobe Illustrator (.ai) files instead of bypassing AD-7 RGB probe. Defaults to `false`. */
   rejectLegacyAi?: boolean;
   ```
   * **근본 설계 포인트**: `Pdfx4Options`/`Pdfx1aOptions` 레벨에서는 `assumeSrgbForUntaggedRgb ?? true`를 기본값으로 적용해, 프로덕션 PDF/X 출력에서 비프로파일 sRGB 이미지가 자동으로 정확한 ICC 변환을 타도록 한다(하위 `convertImageToPdf` 단독 호출 기본값 `false` 하위 호환은 유지).
2. `render-pdf.ts`에서 `x4ctx` 구성 시 `assumeSrgbForUntaggedRgb: (pdfx?.assumeSrgbForUntaggedRgb ?? pdfx1a?.assumeSrgbForUntaggedRgb) ?? true`와 `rejectLegacyAi: (pdfx?.rejectLegacyAi ?? pdfx1a?.rejectLegacyAi) ?? false`를 저장하고 `drawImageItems` → `imageToPdfSnippet` → `convertImageToPdf`까지 전파한다.
3. `image-to-pdf-snippet.ts`가 `convertImageToPdf` 호출 시 `profile: x4.profile`, `assumeSrgbForUntaggedRgb: x4.assumeSrgbForUntaggedRgb`, `rejectLegacyAi: x4.rejectLegacyAi`를 그대로 전달하도록 연결한다.

---

### WP-16 \[High\] — `@publix/dtp-dto`, `@publix/dtp-pdf-gen`, `@publix/cts-pdf-gen` 전파 및 데드 로그 정리

#### 수정 대상 파일

1. `packages/dtp/dto/src/output-job/output-job.schema.ts`
2. `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts` (`buildDtpPdfxOptions`, L226–283)
3. `apps/dtp/pdf-gen/src/daemon/output-job-worker.test.ts`
4. `apps/cts/pdf-gen/src/lib/print-control.ts` (필요 시 옵션 타입/매핑)
5. `apps/cts/pdf-gen/src/press/press.ts` (`buildPressPdfxOptions` L52–97 및 데드 FTP 로그 L209–213)
6. `apps/cts/pdf-gen/src/press/press.test.ts`

#### 세부 구현 지시

1. **`@publix/dtp-dto` (`output-job.schema.ts`)**:
   * `exportPdfx4Schema`와 `exportPdfx1aSchema`에 다음 선택 필드를 추가한다:

     ```ts
     assumeSrgbForUntaggedRgb: z.boolean().optional(),
     rejectLegacyAi: z.boolean().optional(),
     ```
2. **`@publix/dtp-pdf-gen` (`output-job-worker.ts:246-253`)**:
   * `shared` 객체에 다음을 추가한다:

     ```ts
     ...(profile.assumeSrgbForUntaggedRgb !== undefined && {
       assumeSrgbForUntaggedRgb: profile.assumeSrgbForUntaggedRgb,
     }),
     ...(profile.rejectLegacyAi !== undefined && {
       rejectLegacyAi: profile.rejectLegacyAi,
     }),
     ```
3. **`@publix/cts-pdf-gen` (`press.ts:52-97, 209-213`)**:
   * `buildPressPdfxOptions`에서 환경변수 또는 `target.output` 설정(`PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB` 기본 `true`, `PDFX4_REJECT_LEGACY_AI` 기본 `false`)을 명시적으로 파싱해 `shared`에 전달한다.
   * `press.ts:209-213`의 도달 불가능한 `PDFX4`/`PDFX1A` 분기 로그를 정리해 `pdfStandard === 'NONE'` 경로임이 코드상 명확히 드러나도록 수정한다.
4. `output-job-worker.test.ts`와 `press.test.ts`에서 두 옵션의 기본값 및 명시적 override 전파를 검증한다.

---

### WP-17 \[Low\] — `render-pubxbook-cli.ts` PDF/X CLI 플래그 지원

#### 수정 대상 파일

1. `apps/dtp/pdf-gen/src/scripts/render-pubxbook-cli.ts`
2. `apps/dtp/pdf-gen/src/scripts/render-pubxbook-cli.test.ts`

#### 세부 구현 지시

1. `parseArgs`에 선택 인자 `--pdfx4 <presetId>` 또는 `--pdfx1a <presetId>`(상호 배타적, 동시 지정 시 throw), `--spot-color-policy <convert-to-process|preserve>`를 추가한다.
2. 지정된 경우 `loadPdfx4OutputIntent` + `resolvePdfx4IccDir`로 `outputIntent`를 로드해 `generateBookPdf`에 `pdfx` 또는 `pdfx1a` 옵션을 전달한다.
3. `render-pubxbook-cli.test.ts`에 상호 배타 검증 및 옵션 전달 테스트를 추가한다.

## 6. Wave 5 — `@publix/cts-pdf-gen` 후속 파이프라인 결함 수정 (`tiff`, `tiff2`, `proof`, `pdf`)

### WP-18 \[Critical + High\] — `tiff.ts`·`tiff2.ts` 크래시·보안·안정성·ICC 전면 수정

#### 문제 근거

1. **Critical (`tiff.ts:366, 375-378` 및 `tiff2.ts:278, 302-305`)**: `CMYK_MODE`에서 Step 2가 `temp_plate_Cyan.tif`를 `unlink`한 직후, Step 3에서 이미 삭제된 `temp_plate_Cyan.tif`에 대해 `getTiffDimensions(dimPath)`를 호출해 실패한다.
2. **High (보안·안정성)**: `execAsync` 셸 문자열 보간 + `-dNOSAFER`, `catch { touch dst }` 0바이트 빈 판재 생성, 오류 시 `workDir` 미정리, `WAN-IFRAnewspaper26v5.icc` 하드코딩.

#### 수정 대상 파일

1. `apps/cts/pdf-gen/src/tiff/tiff.ts`
2. `apps/cts/pdf-gen/src/tiff/tiff2.ts`
3. `apps/cts/pdf-gen/src/tiff/tiff.test.ts` (신규 단위 테스트)

#### 세부 구현 지시

1. **Step 2/3 삭제 순서 크래시 수정 (Critical)**:
   * Step 2 루프 진입 **전**에 `dimPath`에 대해 `const { width, height } = await getTiffDimensions(dimPath);`를 먼저 조회한다(또는 `mode.deleteSrcAfterExtract` 삭제를 `getTiffDimensions` 완료 후로 이동한다).
   * `width <= 0 || height <= 0`이면 즉시 에러를 throw한다.
2. **셸 인젝션 제거 및 `-dSAFER` 전환 (High)**:
   * 모든 `execAsync(...)` 호출을 `execFileAsync('gs' | 'magick' | ..., [...args], { timeout, maxBuffer })`로 교체한다.
   * `rm -rf "${workDir}"`는 `await rm(workDir, { recursive: true, force: true })`로 교체한다.
   * Ghostscript 인자에서 `-dNOSAFER`를 제거하고 `-dSAFER` + 필요한 읽기 경로만 `--permit-file-read=...`로 허용한다.
3. **0바이트 빈 판재 폴백 제거 (High)**:
   * `catch { await execAsync(\`touch "\${dst}"\`); }`를 삭제하고, `tiffToGrayRaw` 실패 시 명확한 에러 컨텍스트(`plate.name`, `src\`, 원인 에러)와 함께 그대로 throw하여 불량 인쇄판 출력을 원천 차단한다.
4. **`finally` 임시 디렉터리 정리 (High)**:
   * `workDir` 생성 직후 전체 Step 1\~4를 `try { ... } finally { await rm(workDir, { recursive: true, force: true }).catch(...); }`로 감싼다.
5. **ICC 프로파일 경로 연동 (High)**:
   * `join(process.cwd(), 'icc', 'WAN-IFRAnewspaper26v5.icc')` 하드코딩을 제거하고, `process.env.PDFX4_ICC_DIR?.trim() || resolvePdfx4IccDir(...)`와 `target.output?.pdfx4OutputIntent`(미지정 시 기존 기본 프리셋 폴백)를 사용하도록 변경한다.
6. **단위 테스트 신설 (`tiff.test.ts`)**:
   * `CMYK_MODE`에서 `getTiffDimensions`가 `unlink` 전에 호출되는 순서 검증.
   * `tiffToGrayRaw` 실패 시 0바이트 `.gray` 생성 없이 throw 및 `workDir` 정리 검증.
   * `execFile` 인자에 `-dSAFER` 포함 및 `-dNOSAFER` 부재 검증.

---

### WP-19 \[Medium\] — `proof.ts` 임시 PDF 누수 수정

#### 문제 근거

* `apps/cts/pdf-gen/src/proof/proof.ts:74-132`: `generateProofPdf`가 반환한 임시 `pdfPath`를 `deliverProofPdf`가 `proof_${randomUUID()}.pdf`로 복사한 뒤 복사본만 `unlink`하고, 원본 `pdfPath`는 영구 누수한다.

#### 수정 대상 파일

1. `apps/cts/pdf-gen/src/proof/proof.ts`
2. `apps/cts/pdf-gen/src/proof/proof.test.ts` (신규 단위 테스트)

#### 세부 구현 지시

1. `generateAndPrintProof`에서 `pdfPath` 획득 직후 `try { await setProofStatus(target.uid, 'PRINTING'); await deliverProofPdf(target, pdfPath); } finally { await quietUnlinkAsync(pdfPath); }`로 원본 `pdfPath` 정리를 보장한다.
2. 더 나아가 `deliverProofPdf`가 불필요한 이중 `copyFile` 없이 `pdfPath`를 직접 CUPS `printProof`에 넘기거나, `proof_` 접두사가 CUPS 작업명 구분에 필요하다면 `rename` 후 `finally`에서 단일 파일만 정리하도록 단순화한다.
3. `proof.test.ts`에서 성공 및 `printProof` 실패 양쪽 경로 모두에서 임시 PDF가 잔존하지 않음을 검증한다.

---

### WP-20 \[Medium\] — `pdf.ts` 동시성 충돌·타임아웃·FTP 처리 일관화

#### 문제 근거

* `apps/cts/pdf-gen/src/pdf/pdf.ts:21, 41, 54-56`:
  1. `pc_${target.uid}.pdf`에 UUID가 없어 동일 `uid` 재시도·동시 실행 시 충돌 가능.
  2. `execFileAsync('gs', gsArgs)`에 `timeout`·`maxBuffer` 상한이 없음.
  3. `FTP` 타겟 시 로그만 남기고 조용히 `TIFF`/`COMPLETE`로 전이.

#### 수정 대상 파일

1. `apps/cts/pdf-gen/src/pdf/pdf.ts`
2. `apps/cts/pdf-gen/src/pdf/pdf.test.ts` (신규 단위 테스트)

#### 세부 구현 지시

1. L21: `const tempOutputPath = join(tempDir, \`pc\_\${target.uid}\_\${randomUUID()}.pdf\`);\`로 변경한다.
2. L41: `execFileAsync('gs', gsArgs, { timeout: GS_TIMEOUT_MS, maxBuffer: GS_MAX_BUFFER_BYTES })` 상한을 명시한다(예: 5분 / 10MB, 환경변수 override 가능).
3. L54–56: `target.output?.enablePdf === true`이고 `parsed.type === 'FTP'`인 경우, 조용히 `COMPLETE`로 넘기지 않고 `press.ts`와 동일하게 명시적 미지원 에러를 throw(fail-fast, Ghostscript 실행 전 검증)하거나, 기존 `NONE` 정책과 호환이 필요하다면 `logger.warn`으로 승격해 추적 가능하게 한다(권장: `enablePdf === true` + `FTP` 명시적 fail-fast).
4. `pdf.test.ts`에서 UUID 임시 파일명, `finally` 정리, `timeout`/`maxBuffer` 옵션 전달, `FTP` 처리 동작을 검증한다.

## 7. 최종 통합 검증 체크리스트

모든 WP 완료 후 아래 명령이 **전부 0 에러 / 100% PASS**여야 최종 완료로 인정한다.

```bash
# 1. 타입체크 (전 대상 패키지)
pnpm --filter @publix/imaging typecheck
pnpm --filter @publix/pdf-renderer typecheck
pnpm --filter @publix/dtp-dto typecheck
pnpm --filter @publix/dtp-pdf-gen typecheck
pnpm --filter @publix/cts-pdf-gen typecheck

# 2. 단위 테스트 (전 대상 패키지)
pnpm --filter @publix/imaging test
pnpm --filter @publix/pdf-renderer test
pnpm --filter @publix/dtp-dto test
pnpm --filter @publix/dtp-pdf-gen test
pnpm --filter @publix/cts-pdf-gen test
```

### 완료 후 문서 기록

* `docs/plan/2026122405_PDFX4_IMPLEMENTATION_PLAN.md`에 `§11.38` 섹션을 추가하고, `WP-01`\~`WP-20` 구현 커밋 해시, 각 패키지의 typecheck/테스트 결과, 그리고 ISO 15930-7:2010 §6.24·§6.21·§6.20·§6.5.3 및 세부 조항 검증 완료 상태를 기록한다.
---

## 8. 작업 내역 (2026-12-27 완료 기록)

> **요청에 따른 기록 위치**: 사용자의 지시(`"모든 항목을 근사없이 정직하게 모두 구현하고 완료되면 동일한 계획파일에 작업내역을 기록하세요."`)에 따라, 아래 `§7`의 다른 문서(`2026122405...`의 `§11.38`) 대신 **본 계획 파일**에 작업 내역과 검증 결과를 기록한다.
> **기준 커밋**: `65b10093d6e54cd1076c7f73e897fd9fe7a8d5c5`
> **WP-01~WP-20 구현 커밋**: `f89f2091` (`fix: complete PDF/X-4 compliance fixes (WP-01~WP-20)`)
> **FC-01~FC-15 마감 패치 커밋**: `33d7a132` (`fix: finalize PDF/X-4 compliance edge cases (FC-01~FC-15)`)
> **커밋 상태**: 구현 변경은 위 두 커밋으로 기록되었고, 본 문서의 FC-16 기록은 후속 docs 커밋으로 마감한다.

### 8.1 구현 완료 항목 (WP-01 ~ WP-20)

| WP | 상태 | 주요 구현 내용 |
| --- | --- | --- |
| WP-01 | 완료 | `OcConfigInfo`/`/Name` 필수·중복 금지·`/AS` 금지·`/Order` 전체 OCG 포함 검증, walker `/AS`·`/Order` 파싱, 회귀 테스트 추가 |
| WP-02 | 완료 | `evaluateViewerPreferences`, `validateBoxes`의 `allPagesHaveBleedBox` 반환, `/ViewerPreferences` 값·타입 검증 및 테스트 |
| WP-03 | 완료 | PDF/X-4 투명도 그룹 `/Group` 추가, 실제 사용된 투명도만 추적하는 walker 상태 추적, 페이지 그룹 `/CS` 누락·비호환 검사 및 테스트 |
| WP-04 | 완료 | `font-widths.ts` 신설(TrueType/CFF/CID 폭 추출·비교), walker 실제 사용 glyph 폭 검증 및 `R-FONT-WIDTH` 테스트 |
| WP-05 | 완료 | JPXDecode 스트림 필터 정책 분리, Catalog `/Perms` 허용 키 제한, Metadata `/Filter` 거부, Filespec `/EF` 검사, TrapNet/XMP `Trapped` 검증, Pre-separated 판별 및 테스트 |
| WP-06 | 완료 | `classifyGroupColorSpace` 명시적 유니온·RGB 판별 수정, 정규화 EPS RGB 그룹 거부 테스트 |
| WP-07 | 완료 | 불투명 페이지 투명도 판별 `isOpaquePageWithoutTransparency` 재귀 구현(상속 리소스·Form/Pattern·ExtGState·순환 방지), 테스트 신설 |
| WP-08 | 완료 | UUID `instanceId` 검증·이스케이프, XMP `xmpMM:InstanceID` 검증 및 테스트 |
| WP-09 | 완료 | Classic xref entry의 generation/in-use 보존, validation 경로 non-zero generation 지원 및 `validate-helpers.test.ts` 신설 |
| WP-10 | 완료 | 래스터 PDF/X 변환 `preserveGray`·`flattenAlpha`·`-auto-orient`·`-depth 8` 및 변환 인자 테스트 |
| WP-11 | 완료 | EPS/PDF 등 아트워크 변환 프로파일 분기(`profile`), `assumeSrgbForUntaggedRgb` 전파 및 테스트 |
| WP-12 | 완료 | legacy `.ps`/비PDF `.ai` Ghostscript 라우팅, `rejectLegacyAi` 처리 및 테스트 |
| WP-13 | 완료 | custom sRGB ICC pre-validation 및 표준 sRGB 프로파일 defensive copy, ICC tag 정렬 검사, 테스트 |
| WP-14 | 완료 | 이미지 변환 `identify` 포맷 판별(`%n`·안전 경로) 및 멀티프레임 경고·ICC 관련 테스트 보강 |
| WP-15 | 완료 | `Pdfx4Options`/`Pdfx1aOptions` 신규 옵션, `renderPdf`·`imageToPdfSnippet` 전파, 변환 옵션 원본 참조 보존 최적화 및 테스트 |
| WP-16 | 완료 | `OutputJob`/PrintControl 스키마·worker·press 환경변수/override 전파, FTP 로그 분기 수정 및 테스트 |
| WP-17 | 완료 | `render-pubxbook-cli` PDF/X-4·PDF/X-1a 플래그·OutputIntent/ICC 로딩·flatten 설정 연결 및 테스트 |
| WP-18 | 완료 | `tiff.ts`·`tiff2.ts` 삭제 전 치수 조회 순서 수정, `execFile` 전환·`-dSAFER`·`--permit-file-read`, 0바이트 `touch` 제거, `finally` 정리, ICC 디렉터리/프리셋 연동, `tiff.test.ts` 신설 |
| WP-19 | 완료 | `proof.ts` 원본 임시 PDF를 직접 CUPS 전달하고 `finally`에서 `quietUnlinkAsync` 정리, `proof.test.ts` 신설 |
| WP-20 | 완료 | `pdf.ts` UUID 임시 파일명·Ghostscript timeout/maxBuffer 상한(환경변수 override)·FTP fail-fast·`finally` 정리, `pdf.test.ts` 신설 |

### 8.2 신규/보강 테스트 파일

- 신규:
  - `packages/pdf-renderer/src/document-pdf/pdfx4/font-widths.test.ts`
  - `packages/pdf-renderer/src/document-pdf/pdfx/validate-helpers.test.ts`
  - `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.test.ts`
  - `apps/cts/pdf-gen/src/tiff/tiff.test.ts`
  - `apps/cts/pdf-gen/src/proof/proof.test.ts`
  - `apps/cts/pdf-gen/src/pdf/pdf.test.ts`
- 보강: `px4-regressions.test.ts`, `rules.test.ts`, `validate-pdfx4.test.ts`, `render-pdf-pdfx4.test.ts`, `image-to-pdf-snippet-pdfx4.test.ts`, `image-to-pdf-snippet-rgb.test.ts`, imaging `image-to-pdf.test.ts`·`icc-profile.test.ts`, DTP `preset-resolution.test.ts`·`output-job-worker.test.ts`·`render-pubxbook-cli.test.ts`, CTS `press.test.ts` 등.

### 8.3 최종 통합 검증 결과

| 패키지 | Typecheck | Test |
| --- | --- | --- |
| `@publix/imaging` | PASS (`tsc --noEmit`) | PASS — 24 files / 251 tests |
| `@publix/pdf-renderer` | PASS (`tsc --noEmit`) | PASS — 63 files / 693 tests |
| `@publix/dtp-dto` | PASS (`tsc --noEmit`) | PASS — 15 files / 112 tests |
| `@publix/dtp-pdf-gen` | PASS (`tsc --noEmit`) | PASS — 4 files / 45 tests |
| `@publix/cts-pdf-gen` | PASS (`tsc --noEmit`) | PASS — 7 files / 75 tests |

- `§7`의 5개 패키지 typecheck 및 단위 테스트 명령을 모두 실행하여 0 에러 / 전체 PASS를 확인하였다.
- `layout-element` 및 `packages/ui`는 변경하지 않았다.

### 8.4 FC-01 ~ FC-16 최종 마감 패치 작업 내역

- **FC-01 (CFF BCD 실수)**: `cff-parser.ts`에 `decodeCffBcdReal`을 구현하고 `parseCffDictEntries`의 `0x1e` BCD 실수 처리를 교체하여 `FontMatrix`/`defaultWidthX`/`nominalWidthX`를 정확히 파싱. BCD 양수·음수 지수·음수 부호 및 2048 UPM `FontMatrix` 스케일 테스트 추가.
- **FC-02 (CID-keyed CFF FDArray/FDSelect)**: `CffTopDictValues`에 `fdArrayOffset`/`fdSelectOffset`을 추가하고 `parseCffFdSelect`(Format 0/3)와 `parseCffPrivateDict`를 구현. `extractCffGlyphWidths`가 Global Subrs INDEX와 FDArray/FDSelect를 읽어 GID별 Private DICT(`defaultWidthX`/`nominalWidthX`/local Subrs) 및 FD-level `FontMatrix` 스케일을 적용하도록 확장. Format 0/3 및 FD별 폭·FontMatrix 테스트 추가.
- **FC-03 (Type 2 CharString 서브루틴)**: `resolveType2CharStringWidth`에 TN #5177 bias 기반 `callsubr`/`callgsubr`/`return` 실행기, 호출 프레임 스택, 중첩 깊이 10·스텝 상한 4096을 구현. `b0 === 29` longint 오분류 제거, local/global subr 및 깊이 11 순환 테스트 추가.
- **FC-04 (TIFF 안정성·보안)**: `tiff.ts`·`tiff2.ts`의 작업/출력 경로에 `randomUUID()`를 적용하고 선행 `rm(workDir)` 제거. FTP TIFF 타겟을 Ghostscript 전에 fail-fast, PostScript 경로 `\r`/`\n` 이스케이프 및 NUL 거부, `TIFF_EXEC_*`(tiff2는 `TIFF2_EXEC_*` 별칭 포함) 환경변수 timeout/maxBuffer 상한(유효하지 않은 값 경고 후 기본값) 추가. 동일 UID 동시 경로 고유성·FTP 거부·env 상한·개행 경로 테스트 추가.
- **FC-05 (rejectLegacyAi 상위 해석)**: `imageToPdfSnippet`에서 `effectiveRejectLegacyAi`를 `.ai` 분기 이전으로 올리고 경고·`inspectArtworkFileRgb`·`getImageMeta` 생략 경로에 일관 적용. `artwork.pdfx4.rejectLegacyAi=true` 단독 전달 테스트 추가.
- **FC-06 (ImageMagick identify)**: 1차 identify를 `%[profiles]\n%[colorspace]\n` + `${path}[0]` 단일 프레임 조회로 변경하고, 비-PSD 다중 프레임 가능 확장자에만 `-ping -format %n\n` 경량 조회를 수행해 첫 줄 정수로 경고. PSD 단일 조회·2프레임 TIF 경고 테스트 갱신.
- **FC-07 (폰트 폭 보강)**: Type 2 첫 연산자 규칙을 정확한 10개 width-bearing 연산자로 제한하고 escape 12 `dotsection`/스택·산술 연산 처리와 미지원 드로잉 보수 처리 구현. `parseCffCidToGid` 비-CID 가드, Simple TrueType `post` 3.0 `cmap`(Format 4/12·MacRoman 0) 폴백 `parseTrueTypeCmapGlyphNameLookup` 연결, `hmtx` 꼬리 LSB 길이 검증 강화. BCD/escape/`cmap` fallback/hmtx 테스트 추가.
- **FC-08 (OCG)**: `/AS null`을 null-as-absent로 처리, `/Name` 중복 비교 `.trim()` 통일, `collectNestedOcRefs`를 async로 전환해 `/Order` 내부 간접 배열 ref를 역참조하고 OCG dict ref만 기록(사이클 가드 포함). 관련 walker 회귀 테스트 추가.
- **FC-09 (allPagesHaveBleedBox)**: `validateBoxes`가 빈/비정상 `/BleedBox`를 제외하고 유효한 4-숫자 사각형이 있는 페이지만 집계하도록 변경. `/BleedBox []` + `ViewerPreferences /PrintArea /BleedBox`에서 `V-BOXES`·`R-VIEWER-PREFS` 동시 보고 테스트 추가.
- **FC-10 (투명도/Group)**: walker에서 페이지 `/Group null` 및 `/Group /CS null` 우회 차단, render-pdf의 빈 `/BM []` 비투명 판정 통일, 렌더링 시 실제 콘텐츠 스트림의 `gs`/`Do`/`scn` 사용 및 Form/Pattern 재귀 검사 기반 `pageDrawnWithTransparency`로 미사용 투명 리소스 오탐 제거(pdf-lib flush 후 임베디드 페이지 Form 해석). `/Group null`·`/CS null` 및 미사용/실사용 투명 ExtGState 테스트 추가.
- **FC-11 (Filespec/TrapNet)**: `isFilespecDictionary`에 컨텍스트 `assumeFilespec`를 추가해 EmbeddedFiles·주석 `/FS`에서 `/Type` 생략 Filespec을 인식하고, `/EF`가 비어 있지 않은 dictionary인지 검증. TrapNet `/PCM` 비교를 `outputIntentColorSpace` 파라미터(기본 `DeviceCMYK`)로 일반화하고 `validatePdfx4`가 OutputIntent ICC 색공간에서 자동 전달. 관련 테스트 추가.
- **FC-12 (R-PRESEPARATED)**: `separationPlates` 집계에서 `/Separation /All`·`/None` 특수 색판 제외. `/All`·`/None` + `/Cyan` 문서에서 오탐 미발생 테스트 추가.
- **FC-13 (boolean/env 정규화)**: `parseBooleanOption`이 trim·case-insensitive `true`/`false`/`1`/`0`을 지원하고 잘못된 값은 경고 후 기본값으로 폴백. `print-control.ts`에 DB 컬럼 미존재 런타임 override 문서화. 정규화·경고 테스트 추가.
- **FC-14 (Low 정리)**: `classifyGroupColorSpace` JSDoc 반환값을 `'Unknown'`으로 수정, `isResourcesDictOpaque`의 `visited`를 `Set<string>`로 전환, 비-스트림 Pattern `PDFDict` 허용·비정상 값 보수적 `false` 통일. Pattern 테스트 추가.
- **FC-15 (CLI/env 경고)**: `render-pubxbook-cli`에서 `--spot-color-policy`를 PDF/X 플래그 없이 단독 지정 시 경고. `pdf.ts`의 환경변수 파서를 공용 `exec-limits.ts`로 통합해 비어 있지 않은 잘못된 값(`0`/`-5`/`5m` 등)은 경고 후 기본값 사용. 관련 테스트 추가.
- **FC-16 (문서)**: 본 §8에 기준 커밋 `f89f2091`, 마감 패치 커밋 `33d7a132`, 최종 5개 패키지 typecheck·테스트 결과를 기록하였다.
- **최종 통합 검증**: 위 §8.3 결과(총 1,176 테스트: 251+693+112+45+75) 모두 PASS, 0 에러.
- **신규 파일**: `apps/cts/pdf-gen/src/lib/exec-limits.ts` (공용 환경변수 exec 상한 파서).
