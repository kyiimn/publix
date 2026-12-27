# PDF/X-1a:2001 / 2003 버전 분기 옵션 추가 구현 계획서

> **목표:** 기존 PDF/X-1a 파이프라인(`packages/pdf-renderer/src/document-pdf/pdfx1a/*`, `render-pdf.ts`)에 \*\*`version?: '2001' | '2003'` 옵션(기본값 `'2001'`)\*\*을 추가하여 ISO 15930-1:2001(PDF/X-1a:2001)과 ISO 15930-4:2003(PDF/X-1a:2003)을 모두 규격에 맞게 생성·검증한다. **하위 호환 불변식:** `version` 옵션을 생략하면 기본값 `'2001'`이 적용되며, 기존 모든 2001 테스트와 출력 바이트는 100% 불변이다. **참고 (`packages/pdf-flatten`):** 2001과 2003 모두 투명도 금지·색공간 제한이 동일하고 최종 PDF 헤더 버전은 `stampPdfx1a`가 기록하므로, **`pdf-flatten` C++ 코드는 수정할 필요가 없다.**

---

## 0. ISO 15930-1:2001 vs ISO 15930-4:2003 규격 분기 대조표

| 검증/스탬프 항목 | `version: '2001'` (기본값, ISO 15930-1) | `version: '2003'` (ISO 15930-4) |
| :--- | :--- | :--- |
| PDF 헤더 버전 | `%PDF-1.3` | `%PDF-1.4` |
| Catalog `/Version` 상한 | `<= 1.3` | `<= 1.4` |
| Info `/GTS_PDFXVersion` | `(PDF/X-1:2001)` 필수 | `(PDF/X-1a:2003)` 필수 |
| Info `/GTS_PDFXConformance` | `(PDF/X-1a:2001)` 필수 | **미기록 / 존재 시 위반** (ISO 15930-4 §6.9) |
| OutputIntent `/Info` 키 | **금지** (제공 시 무시 + warn) | **허용 / `DestOutputProfile` 존재 시 필수** (ISO 15930-4 §6.2.2) |
| Catalog `/Metadata` (XMP) | **금지** (`R-X1A-CATALOG`) | **선택 허용** |
| 투명도·`JBIG2Decode`·`LZWDecode`·`JPXDecode`·`Crypt` | 전면 금지 | **동일하게 전면 금지** (ISO 15930-4 §6.5, §6.16) |
| 허용 색공간 (`DeviceCMYK`, `DeviceGray`, `Separation`, `DeviceN`, `Indexed`) | 동일 (RGB/Lab/ICCBased 금지) | **동일** (ISO 15930-4 §6.2.3) |

---

## 1. 작업 의존성 그래프 (DAG)

```text
[X2003-01] types.ts / index.ts — Pdfx1aVersion 타입 및 버전별 스펙 테이블 추가
   ├──▶ [X2003-02] stamp-pdfx1a.ts — 헤더·Info·OutputIntent /Info 분기 스탬핑
   ├──▶ [X2003-03] rules.ts — evaluateX1aCatalog 버전별 /Metadata·/Version 분기
   │       └──▶ [X2003-04] validate-pdfx1a.ts — 헤더·OutputIntent·Info·Catalog 검증 분기
   └──▶ [X2003-05] render-pdf.ts (+ .env.example) — version 옵션 및 PDFX1A_VERSION 환경변수 연결
           └──▶ [X2003-06] 단위·통합 회귀 테스트 (2001 불변 + 2003 정합 + 교차 부정 통제)
```

---

## 2. 원자 작업 단위별 상세 수정 명세 (`X2003-01` \~ `X2003-06`)

---

### X2003-01. 버전 타입 및 스펙 테이블 정의

* **대상 파일:**
  * `packages/pdf-renderer/src/document-pdf/pdfx1a/types.ts`
  * `packages/pdf-renderer/src/document-pdf/pdfx1a/index.ts`
* **수정 명세:**
  * 기존 상수(`PDFX1A_PDF_HEADER_VERSION`, `GTS_PDFX_VERSION_PDFX1`, `GTS_PDFX_CONFORMANCE_PDFX1A`)는 하위 호환을 위해 그대로 유지하고, 2003 상수와 통합 스펙 테이블 `PDFX1A_VERSION_SPECS`를 추가한다.

```ts
// packages/pdf-renderer/src/document-pdf/pdfx1a/types.ts
/** Supported PDF/X-1a edition years. */
export const PDFX1A_VERSIONS = ['2001', '2003'] as const;

/** PDF/X-1a edition selector (`'2001'` = ISO 15930-1, `'2003'` = ISO 15930-4). */
export type Pdfx1aVersion = (typeof PDFX1A_VERSIONS)[number];

/** Default PDF/X-1a edition preserving existing behavior. */
export const DEFAULT_PDFX1A_VERSION: Pdfx1aVersion = '2001';

/** PDF/X-1a:2003 compliant header version (PDF 1.4). */
export const PDFX1A_2003_PDF_HEADER_VERSION = '%PDF-1.4';

/** `GTS_PDFXVersion` Info value for PDF/X-1a:2003 (ISO 15930-4 §6.9). */
export const GTS_PDFX_VERSION_PDFX1A_2003 = 'PDF/X-1a:2003';

/** Per-edition normative constants for PDF/X-1a stamping and validation. */
export type Pdfx1aVersionSpec = {
  readonly version: Pdfx1aVersion;
  readonly label: string;
  readonly pdfHeaderVersion: string;
  readonly maxCatalogPdfVersion: number;
  readonly gtsPdfxVersion: string;
  readonly gtsPdfxConformance?: string;
  readonly allowOutputIntentInfo: boolean;
  readonly allowCatalogMetadata: boolean;
};

export const PDFX1A_VERSION_SPECS: Readonly<Record<Pdfx1aVersion, Pdfx1aVersionSpec>> = {
  '2001': {
    version: '2001',
    label: 'PDF/X-1a:2001',
    pdfHeaderVersion: PDFX1A_PDF_HEADER_VERSION,
    maxCatalogPdfVersion: 1.3,
    gtsPdfxVersion: GTS_PDFX_VERSION_PDFX1,
    gtsPdfxConformance: GTS_PDFX_CONFORMANCE_PDFX1A,
    allowOutputIntentInfo: false,
    allowCatalogMetadata: false,
  },
  '2003': {
    version: '2003',
    label: 'PDF/X-1a:2003',
    pdfHeaderVersion: PDFX1A_2003_PDF_HEADER_VERSION,
    maxCatalogPdfVersion: 1.4,
    gtsPdfxVersion: GTS_PDFX_VERSION_PDFX1A_2003,
    allowOutputIntentInfo: true,
    allowCatalogMetadata: true,
  },
};

export const resolvePdfx1aVersionSpec = (
  version: Pdfx1aVersion = DEFAULT_PDFX1A_VERSION,
): Pdfx1aVersionSpec => {
  if (version !== '2001' && version !== '2003') {
    throw new Error(`Pdfx1a: unsupported version "${String(version)}" (expected "2001" or "2003")`);
  }
  return PDFX1A_VERSION_SPECS[version];
};
```

* `Pdfx1aOptions`에 `version?: Pdfx1aVersion;` 추가.
* `pdfx1a/index.ts`에서 신규 타입·상수(`PDFX1A_VERSIONS`, `Pdfx1aVersion`, `DEFAULT_PDFX1A_VERSION`, `PDFX1A_VERSION_SPECS`, `resolvePdfx1aVersionSpec`) re-export.

---

### X2003-02. `stampPdfx1a` 버전별 분기 스탬핑

* **선행 조건:** `X2003-01`
* **대상 파일:** `packages/pdf-renderer/src/document-pdf/pdfx1a/stamp-pdfx1a.ts`
* **수정 명세:**
  1. `StampPdfx1aOptions`에 `version?: Pdfx1aVersion;` 추가 (생략 시 `'2001'`).
  2. `assertValidPdfx1aOutputIntent(outputIntent, version = DEFAULT_PDFX1A_VERSION)`:
     * `2001`: 기존 규칙 100% 유지.
     * `2003`: `outputIntent.info`가 명시되었는데 공백 문자열이면 오류 발생.
  3. **헤더 생성:** `const pdfHeader = Buffer.from(`\${spec.pdfHeaderVersion}\\n%\\xE2\\xE3\\xCF\\xD3\\n`, 'latin1');`
  4. **Info 사전 생성 (`L197-208`):**

     ```ts
     const gtsLines = spec.gtsPdfxConformance !== undefined
       ? `/GTS_PDFXVersion (${spec.gtsPdfxVersion})\n/GTS_PDFXConformance (${spec.gtsPdfxConformance})`
       : `/GTS_PDFXVersion (${spec.gtsPdfxVersion})`;
     ```
  5. **OutputIntent `/Info` 처리 (`L220-228`):**

     ```ts
     if (spec.allowOutputIntentInfo) {
       // ISO 15930-4 §6.2.2: /Info is required when DestOutputProfile is present.
       const oiInfoText =
         outputIntent.info !== undefined && outputIntent.info.trim().length > 0
           ? outputIntent.info
           : (outputIntent.outputCondition !== undefined && outputIntent.outputCondition.trim().length > 0
               ? outputIntent.outputCondition
               : outputIntent.outputConditionIdentifier);
       oiLines.push(`/Info ${encodePdfTextString(oiInfoText).toString('latin1')}`);
     } else if (outputIntent.info !== undefined) {
       logger.warn('Ignoring OutputIntent info because PDF/X-1a:2001 OutputIntent has no /Info key (ISO 15930-1)', {
         ...(outputIntent.registryName !== undefined && { registryName: outputIntent.registryName }),
         info: outputIntent.info,
       });
     }
     ```
  6. `readCatalogInfo`의 `label`에 `spec.label` 전달, `computeTrailerId`의 `conformance`에 `spec.gtsPdfxConformance ?? spec.gtsPdfxVersion` 전달.

---

### X2003-03. `rules.ts` Catalog 규칙 버전 분기

* **선행 조건:** `X2003-01`
* **대상 파일:** `packages/pdf-renderer/src/document-pdf/pdfx1a/rules.ts` (L189–238)
* **수정 명세:**
  * `evaluateX1aCatalog(catalog: RuleNode, location: string, version: Pdfx1aVersion = DEFAULT_PDFX1A_VERSION)`:

    ```ts
    const X1A_2001_CATALOG_PROHIBITED_KEYS = ['Metadata', 'OCProperties', 'AcroForm', 'OpenAction', 'AA'] as const;
    const X1A_2003_CATALOG_PROHIBITED_KEYS = ['OCProperties', 'AcroForm', 'OpenAction', 'AA'] as const;
    
    export const evaluateX1aCatalog = (
      catalog: RuleNode,
      location: string,
      version: Pdfx1aVersion = DEFAULT_PDFX1A_VERSION,
    ): RuleViolation[] => {
      const spec = resolvePdfx1aVersionSpec(version);
      const prohibitedKeys = spec.allowCatalogMetadata
        ? X1A_2003_CATALOG_PROHIBITED_KEYS
        : X1A_2001_CATALOG_PROHIBITED_KEYS;
      // 이하 prohibitedKeys 및 spec.maxCatalogPdfVersion (1.3 vs 1.4) 적용
    ```

---

### X2003-04. `validatePdfx1a` 버전별 분기 검증

* **선행 조건:** `X2003-01`, `X2003-03`
* **대상 파일:** `packages/pdf-renderer/src/document-pdf/pdfx1a/validate-pdfx1a.ts`
* **수정 명세:**
  1. `ValidatePdfx1aOptions`에 `version?: Pdfx1aVersion;` 추가 (생략 시 `'2001'`).
  2. **헤더 검증 (`L329-338`):** `spec.pdfHeaderVersion` (`%PDF-1.3` vs `%PDF-1.4`)과 대조.
  3. **OutputIntent 검증 (`validateX1aOutputIntent`, `L91-125`):**
     * 허용 키 집합 분기:
       * `2001`: `X1A_2001_OUTPUT_INTENT_ALLOWED_KEYS` (`/Info` 미포함, 기존과 동일).
       * `2003`: `X1A_2003_OUTPUT_INTENT_ALLOWED_KEYS` (`'Info'` 포함).
     * `2003`일 때 `hasProfileEntry`가 참이면 `/Info` 텍스트가 비어 있지 않은지 검증(ISO 15930-4 §6.2.2; 누락 시 `V-CATALOG-OI` 위반).
  4. **Info 사전 검증 (`validateX1aInfo`, `L293-298`):**

     ```ts
     if (gtsVersion !== spec.gtsPdfxVersion) {
       violations.push({
         ruleId: 'V-INFO',
         message: `Info GTS_PDFXVersion must be ${spec.gtsPdfxVersion}`,
       });
     }
     if (spec.gtsPdfxConformance !== undefined) {
       if (gtsConformance !== spec.gtsPdfxConformance) {
         violations.push({
           ruleId: 'V-INFO',
           message: `Info GTS_PDFXConformance must be ${spec.gtsPdfxConformance}`,
         });
       }
     } else if (gtsConformance !== undefined) {
       violations.push({
         ruleId: 'V-INFO',
         message: `Info GTS_PDFXConformance must not be present for ${spec.label}`,
       });
     }
     ```
  5. **Catalog 검증 (`L390`):** `evaluateX1aCatalog({ ...catalog, entries: catalogEntries }, 'Catalog', version)` 전달.

---

### X2003-05. `renderPdf` 및 환경변수 연동

* **선행 조건:** `X2003-01`, `X2003-02`, `X2003-04`
* **대상 파일:**
  * `packages/pdf-renderer/src/document-pdf/render-pdf.ts`
  * `apps/cts/pdf-gen/.env.example`
  * `apps/dtp/pdf-gen/.env.example`
* **수정 명세:**
  1. `render-pdf.ts`에 `PDFX1A_VERSION` 환경변수 파서 추가:

     ```ts
     const parseOptionalPdfx1aVersionEnv = (raw: string | undefined): Pdfx1aVersion | undefined => {
       if (raw === undefined || raw.trim() === '') return undefined;
       const trimmed = raw.trim();
       if (trimmed !== '2001' && trimmed !== '2003') {
         throw new Error(`Pdfx1a: PDFX1A_VERSION must be "2001" or "2003" (got "${raw}")`);
       }
       return trimmed;
     };
     ```
  2. `renderPdf` 내부에서 버전 확정 (우선순위: `pdfx1a.version` > `process.env.PDFX1A_VERSION` > `'2001'`):

     ```ts
     const pdfx1aVersion: Pdfx1aVersion =
       pdfx1a.version ?? parseOptionalPdfx1aVersionEnv(process.env.PDFX1A_VERSION) ?? DEFAULT_PDFX1A_VERSION;
     resolvePdfx1aVersionSpec(pdfx1aVersion); // 잘못된 값 조기 실패
     ```
  3. `assertValidPdfx1aOutputIntent(copiedOutputIntent, pdfx1aVersion)`, `stampPdfx1a({ ..., version: pdfx1aVersion })`, `validatePdfx1a(outputPath, { ..., version: pdfx1aVersion })`에 일관 전달.
  4. `.env.example` 2곳에 선택 항목 문서화:

     ```dotenv
     # Optional: PDF/X-1a edition ("2001" = ISO 15930-1 default, "2003" = ISO 15930-4)
     # PDFX1A_VERSION=2001
     ```

---

### X2003-06. 단위·통합 회귀 테스트

* **선행 조건:** `X2003-01` \~ `X2003-05`
* **대상 파일:**
  * `packages/pdf-renderer/src/document-pdf/pdfx1a/types.test.ts`
  * `packages/pdf-renderer/src/document-pdf/pdfx1a/rules.test.ts`
  * `packages/pdf-renderer/src/document-pdf/pdfx1a/stamp-pdfx1a.test.ts`
  * `packages/pdf-renderer/src/document-pdf/pdfx1a/validate-pdfx1a.test.ts`
  * `packages/pdf-renderer/src/document-pdf/render-pdf-pdfx1a.test.ts`
  * `packages/pdf-renderer/src/document-pdf/render-pdf-pdfx1a.integration.test.ts`
* **필수 테스트 케이스:**
  1. **하위 호환 (2001 기본값):** 기존 테스트 파일 수정 없이 100% 통과.
  2. **2003 스탬프 & 검증 정상 통과:** `version: '2003'` 실행 시 `%PDF-1.4` 헤더, `/GTS_PDFXVersion (PDF/X-1a:2003)` 단독(no `GTS_PDFXConformance`), OutputIntent `/Info` 포함, `validatePdfx1a(..., { version: '2003' })` 통과.
  3. **교차 부정 통제:**
     * 2003으로 스탬프한 PDF를 `validatePdfx1a(..., { version: '2001' })`로 검증 → `V-HEADER`, `V-INFO`, `V-CATALOG-OI` 위반 적발 확인.
     * 2001로 스탬프한 PDF를 `validatePdfx1a(..., { version: '2003' })`로 검증 → `V-HEADER`, `V-INFO` 위반 적발 확인.
  4. **2003 전용 경계 규칙:**
     * `Catalog /Metadata` 존재 시 `2001` 실패 / `2003` 통과.
     * `Catalog /Version /1.4` → `2001` 실패 / `2003` 통과; `/1.5` → 양쪽 모두 실패.
     * `JBIG2Decode`·`/SMask`·`DeviceRGB` → `2003`에서도 동일하게 실패.
  5. **실 바이너리 통합 테스트 (`render-pdf-pdfx1a.integration.test.ts`):** 반투명 사각형 + 한글 폰트 지면을 `version: '2003'`으로 `render → flatten → stampPdfx1a → validatePdfx1a` E2E 통과 및 `qpdf --check` 무오류 확인.

```bash
# 최종 검증 커맨드
pnpm -r typecheck
pnpm --filter @publix/pdf-renderer test -- pdfx1a render-pdf-pdfx1a
```