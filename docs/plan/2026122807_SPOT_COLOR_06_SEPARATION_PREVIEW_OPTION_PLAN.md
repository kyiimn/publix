# 2026122807 — 별색(Spot Color) 지원 Phase 6 (옵션): 분판 미리보기 (Separation Preview)

> **상태 (2026-12-28):** **옵션 계획 (별도 지시 시 실행)**. 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](https://www.google.com/search?q=.%2F2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **실행 조건:** Phase 3(PDF 별색/DeviceN 출력) 및 Phase 5(`layout-editor` Ink Manager) 완료 후, **사용자의 별도 착수 지시가 있을 때만 구현**한다. **대상 패키지:** `apps/dtp/pdf-gen`, `apps/dtp/api`, `@publix/layout-editor`. **CTS 격리:** CTS에는 분판 미리보기 기능을 노출하지 않는다(`NEWSPAPER_PROFILE.separationPreview = false`). **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** 브라우저 DOM/Canvas에서 별색 감산 혼합과 오버프린트를 가짜로 흉내 내는 근사 구현을 **절대 금지**한다. 실제 인쇄 출력 PDF를 Ghostscript `tiffsep`로 분판한 채널 데이터를 단일 소스로 사용한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

---

## 1. 아키텍처 근거

브라우저 sRGB DOM/Canvas만으로는 다음 4가지를 정확히 시뮬레이션할 수 없다:

1. 별색 잉크 간 감산 혼합(Subtractive Mixing) 및 불투명 잉크(`opaque`) 차폐
2. `/OP`·`/op`·`/OPM 1` non-zero 오버프린트 결과
3. `/DeviceN`·`/NChannel` Type 4 PostScript `TintTransform`
4. OutputIntent ICC 기준 실제 망점 농도 및 총 잉크량(TAC, Total Area Coverage)

따라서 **`@publix/pdf-renderer`가 생성한 실제 출력 대상 PDF를 Ghostscript `tiffsep` 디바이스로 분판 래스터화**해 판별 8-bit 커버리지 채널을 추출하고, 클라이언트가 개별 판 ON/OFF·흑백 망점 보기·커서 위치 잉크량(%) 리드아웃·TAC 한계 초과 히트맵을 합성하는 정식 아키텍처를 채택한다.

---

## 2. 세분화된 작업 단위 (Work Units — 별도 지시 시 실행)

### WU-SC06-01: 서버 분판 채널 생성기 (`apps/dtp/pdf-gen`)

* **신규 파일**:
  * `apps/dtp/pdf-gen/src/separation-preview/render-separations.ts`
  * `apps/dtp/pdf-gen/src/separation-preview/render-separations.test.ts`
* **상세 스펙**:
  * 입력: `{ companyUid, titleUid?, documentData, pageNumber, dpi: 72 | 150, outputPresetUid?, inkManagerOverride? }`.
  * 파이프라인:
    1. 대상 1페이지만 `generateDtpDocumentPdf`로 임시 PDF 생성(`InkManager`·Aliasing·`spotColorPolicy` 반영).
    2. Ghostscript 실행: `gs -dSAFER -dBATCH -dNOPAUSE -sDEVICE=tiffsep -r{dpi} -dFirstPage=1 -dLastPage=1 -sOutputFile={tmpDir}/page.tif {pdfPath}`
    3. 생성된 판별 8-bit 그레이스케일 TIFF(`Cyan`, `Magenta`, `Yellow`, `Black`, `(SpotName).tif`) 목록 탐색.
    4. 각 판의 8-bit 커버리지 데이터를 무손실 8-bit Grayscale PNG로 변환하고, 판별 **잉크 사용률(%)** 및 **표시용 대표 sRGB hex** 산출.
    5. 픽셀 단위 총 잉크량 `TAC(x,y) = sum_plate(coverage(x,y))`의 `maxTacPct` 산출.
    6. `finally` 블록에서 임시 디렉터리 완전 정리.
  * 동시성 제어: 동시 Ghostscript 프로세스 수 상한 세마포어 + `sha256(pageJson + inkManager + dpi)` 단기 캐시(TTL 5분).

### WU-SC06-02: 분판 미리보기 API (`apps/dtp/api`)

* **신규 파일**:
  * `apps/dtp/api/src/modules/editor/separation-preview/separation-preview.route.ts`
  * `apps/dtp/api/src/modules/editor/separation-preview/separation-preview.controller.ts`
  * `apps/dtp/api/src/modules/editor/separation-preview/separation-preview.service.ts`
* **엔드포인트**:
  * `POST /documents/:uid/separation-preview` (`companyUid` 및 문서 열람 권한 필수 검증)
  * 응답 페이로드:

    ```ts
    type SeparationPreviewResponse = {
      widthPx: number;
      heightPx: number;
      dpi: number;
      maxTacPct: number;
      plates: Array<{
        id: string;
        name: string;
        type: 'process' | 'spot';
        previewHex: string;
        coveragePct: number;
        channelPngBase64: string;
      }>;
    };
    ```

### WU-SC06-03: 분판 미리보기 패널 & 감산 합성기 (`@publix/layout-editor`)

* **수정 파일**:
  * `packages/layout-editor/src/components/features/features.ts` (`separationPreview?: boolean` — `NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`)
* **신규 파일**:
  * `packages/layout-editor/src/lib/separation-compositor.ts`
  * `packages/layout-editor/src/lib/separation-compositor.test.ts`
  * `packages/layout-editor/src/components/pane/separation-preview-pane.tsx`
  * `packages/layout-editor/src/components/overlay/separation-preview-overlay.tsx`
* **기능 스펙 (InDesign Separation Preview 패널 동등)**:
  * 모드 전환: `끄기` / `분판(Separations)` / `잉크 제한(Ink Limit — 200~400% 슬라이더)`.
  * 판 목록: `CMYK` 4판 + 모든 별색판.
    * 눈 아이콘으로 개별 판 ON/OFF.
    * 단일 판만 ON 상태일 때 InDesign과 동일하게 **흑백 망점 농도 보기** 토글 지원.
    * 캔버스 위 마우스 커서 위치의 **실시간 판별 잉크 농도(%) 및 합계 TAC(%) 리드아웃** 표시.
  * `separation-compositor.ts`는 Phase 1의 감산 혼합 공식(`blendSubtractiveInksToRgb`와 동일 모델)으로 활성화된 판들만 픽셀 합성한다.

---

## 3. 검증 게이트 (G6 — 별도 지시 시)

1. 오버프린트된 Cyan + Yellow 겹침 영역이 녹아웃 대비 올바른 녹색으로 합성되는지 픽셀 검증.
2. 단일 별색판만 ON 했을 때 해당 별색 객체 및 Mixed Ink 내 해당 채널만 정확히 노출되는지 검증.
3. TAC 임계값(280%) 초과 픽셀이 잉크 제한 히트맵에서 정확히 강조되는지 수치 검증.
4. Ink Aliasing(A→B) 적용 후 분판 목록에서 A가 사라지고 B 판에 통합되는지 검증.