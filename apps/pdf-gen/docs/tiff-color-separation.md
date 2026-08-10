# paper-gen TIFF Color Separation (분판) 기술 문서

> paper-gen 프로젝트의 `apps/pdf-gen` 패키지에서, press-PDF를 1-bit halftoned TIFF (C, M, Y, K 판)로 변환하는 전체 파이프라인을 설명합니다.
>
> 이 문서를 읽은 개발자가 시스템을 처음부터 다시 구축할 수 있을 정도로 상세하게 기술합니다.

---

## 1. 파이프라인 개요

TIFF 분판 브랜치는 공정모니터링(PrintControl) 시스템에서 `TIFF` 상태로 들어온 작업을 처리합니다.
이미 press-PDF 단계에서 만들어진 인쇄용 PDF를 입력으로 받아, 최종 출력물인 신문 인쇄 판(CTP Plate)에 사용할 4도 분판 TIFF를 생성합니다.

전체 흐름은 다음과 같습니다.

```
[PrintControl: TIFF] --(1)--> [상태: TIFF_GEN]
                |
                v
[press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf] --(2)--> [PDF 읽기]
                |
                v
[Step 1: 분판 (Contone Separation)] -- gs tiffsep, 1200 DPI, ICC profile
                |
                +--> temp_plate(Cyan).tif
                +--> temp_plate(Magenta).tif
                +--> temp_plate(Yellow).tif
                +--> temp_plate(Black).tif
                |
                v
[Step 2: RAW 추출] -- @paper-gen/imaging tiffToGrayRaw(), 8-bit grayscale raw
                |
                +--> temp_plate_Cyan.gray
                +--> temp_plate_Magenta.gray
                +--> temp_plate_Yellow.gray
                +--> temp_plate_Black.gray
                |
                v
[Step 3: 망점 처리 (Halftoning/Screening)] -- gs tiffg4, PostScript halftone
                |
                +--> output_Cyan.tif
                +--> output_Magenta.tif
                +--> output_Yellow.tif
                +--> output_Black.tif
                |
                v
[Output 저장] -- enableTiff + LOCAL일 때만 저장
                |
                v
[상태: COMPLETE, psAt timestamp 기록]
```

각 단계의 목적을 한 줄로 정리하면 다음과 같습니다.

| 단계 | 도구 | 목적 |
|------|------|------|
| Step 1 | Ghostscript `tiffsep` | press-PDF를 CMYK 4채널의 연조(Contone) TIFF로 분리하고, ICC 프로파일 기반 색상 변환 및 블랙 오버프린트를 적용합니다. |
| Step 2 | `@paper-gen/imaging` `tiffToGrayRaw()` (ImageMagick `magick`) | 각 채널 TIFF에서 헤더를 제거한 8-bit 흑백(raw) 픽셀 데이터만 추출합니다. |
| Step 3 | `@paper-gen/imaging` `getTiffDimensions()` + Ghostscript `tiffg4` + PostScript | 각 채널을 판별 최적화 주파수, rational-tangent 각도, Euclidean dot으로 1-bit 망점화합니다. |
| Output | `@paper-gen/storage` | LOCAL 설정 시 `output/{companyUid}/tiff/` 아래에 `{filename}_{C/M/Y/K}.tif`로 저장합니다. |

---

## 2. 작업 시작과 상태 관리

### 2.1 PrintControl 조회

`fetchPrintControl('TIFF')`는 Prisma의 `printControl` 테이블에서 `status = 'TIFF'`인 행 중 `pressedAt` 기준으로 가장 오래된 행 1개를 조회합니다.

반환된 `PrintControlTarget` 객체는 다음 필드를 포함합니다.

| 필드 | 의미 |
|------|------|
| `uid` | PrintControl 행의 고유 ID |
| `version` | 낙관적 락 버전 |
| `companyUid` | 언론사 UID (`publish → media → company`) |
| `pubDate` | 발행일 (YYYYMMDD) |
| `output` | 출력 설정 (enableTiff, tiffTarget 등) |
| `mediaId` | 매체 ID |
| `editionId` | 판 ID |
| `sectionCode` | 섹션 코드 |
| `regionCode` | 지역 코드 |
| `adRegionCode` | 광고지역 코드 (없으면 null) |
| `page` | 면 번호 |

### 2.2 상태 전이

```text
TIFF -> TIFF_GEN -> COMPLETE
          |
          +-> ERROR (예외 발생 시)
```

`updateStatus(uid, status, version, extra?)`는 `version` 조건으로 업데이트하여 동시성 충돌을 방지합니다.
`psAt`은 Step 3까지 정상 종료된 시점에 기록됩니다.
예외가 발생하면 `updateStatusWithError`로 `ERROR` 상태를 기록합니다.

---

## 3. 입력 PDF 경로

press-PDF는 다음 규칙으로 storage에 저장되어 있습니다.

```text
press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf
```

`buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate })`가 이 경로를 만들고, `storage.getPath(...)`로 실제 파일 시스템 경로를 얻습니다.

TIFF 단계는 press-PDF가 이미 존재한다고 가정합니다.
press-PDF 자체를 생성하는 로직은 본 문서 범위 밖입니다.

---

## 4. Step 1: 분판 (Contone Separation)

### 4.1 실행 명령어

```bash
gs \
  -sDEVICE=tiffsep \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -dTextAlphaBits=1 \
  -dGraphicsAlphaBits=1 \
  -sCompression=lzw \
  -sDefaultCMYKProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc" \
  -sOutputICCProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc" \
  -dRenderIntent=1 \
  -dBlackText=true \
  -dKPreserve=2 \
  -dOverprint=/enable \
  -dOPM=1 \
  -dUseCIEColor=true \
  -dTrapX=4 -dTrapY=4 \
  -sOutputFile="temp_plate.tif" \
  -c "<< /TrapOrder [3 1 0 2] >> setpagedevice" \
  -f input.pdf
```

> **참고**: `-dTrapX`/`-dTrapY`와 `-c` TrapOrder는 자동 트래핑(Captrap) 활성화 옵션입니다.
> Ghostscript가 `ENABLE_TRAPPING` 설정으로 빌드된 경우에만 동작합니다.
> 비활성화 빌드에서는 이 옵션들이 조용히 무시됩니다. 빌드 확인 방법은 4.5절 참조.

### 4.2 tiffsep 장치

`-sDEVICE=tiffsep`은 Ghostscript의 TIFF 분판 장치입니다.
입력 PDF를 CMYK 4색 채널로 분리하여 별도의 TIFF 파일로 출력합니다.

입력 파일 `input.pdf`가 1페이지라면 다음 파일들이 생성됩니다.

| 파일명 | 의미 |
|--------|------|
| `temp_plate.tif` | 4채널 합성 미리보기용 (출력 데이터 아님) |
| `temp_plate(Cyan).tif` | 청색 판 (C) |
| `temp_plate(Magenta).tif` | 적색 판 (M) |
| `temp_plate(Yellow).tif` | 황색 판 (Y) |
| `temp_plate(Black).tif` | 먹색 판 (K) |

파일명에 괄호가 들어가므로 후속 단계에서 shell 인자로 넘길 때 반드시 따옴표 처리가 필요합니다.

### 4.3 주요 옵션 상세 설명

#### `-r1200`

출력 해상도를 1200 DPI로 설정합니다.
신문 인쇄용 CTP 출력의 일반적인 표준 해상도입니다.
1200 DPI에서 100 LPI를 적용하면 한 망점 셀당 12x12 픽셀을 사용할 수 있어 약 145단계의 회색 계조를 표현할 수 있습니다.
(1200 / 100 = 12)

#### `-dTextAlphaBits=1` / `-dGraphicsAlphaBits=1`

안티앨리어싱을 끕니다.
값이 4일 경우 텍스트나 그래픽 가장자리에 회색조 픽셀이 생겨, 이후 1-bit 망점 처리에서 글자 주변에 불필요한 점(Fringing)이 생깁니다.
1-bit TIFF를 만들 때는 입력 데이터가 선명한 계단 형태여야 최종 인쇄물이 깨끗합니다.

#### `-sCompression=lzw`

LZW 무손실 압축을 적용합니다.
임시 contone TIFF는 용량이 크기 때문에 압축이 필요합니다.
JPEG 같은 손실 압축은 망점에 노이즈를 추가하므로 사용하지 않습니다.

#### `-sDefaultCMYKProfile` / `-sOutputICCProfile`

입력 PDF와 출력 TIFF 모두에 WAN-IFRA 신문용 ICC 프로파일을 적용합니다.
프로파일 경로는 반드시 절대 경로로 지정해야 합니다.

#### `-dRenderIntent=1`

렌더링 의도를 Relative Colorimetric(상대 측색)으로 설정합니다.
RGB 등 넓은 색영역을 신문 CMYK의 좁은 색영역으로 변환할 때 색상 관계를 보존합니다.

#### `-dBlackText=true`

순수 검정 텍스트를 K(Black) 판에만 배치하도록 유도합니다.
이 옵션은 RGB 0,0,0 텍스트나 K100% 텍스트가 C, M, Y 판에 퍼지지 않도록 돕습니다.

#### `-dKPreserve=2`

Black Preservation 모드입니다.
검정 성분이 4도 흑백(Rich Black)으로 분해되지 않고 K 채널에 최대한 보존되도록 합니다.

#### `-dOverprint=/enable` / `-dOPM=1`

오버프린트를 활성화하고, OPM(Overprint Mode)을 1로 설정합니다.
이는 상위 오브젝트가 K100%일 때 하위 오브젝트를 knockout하지 않고 그 위에 인쇄하도록 합니다.
검은 글씨가 컬러 배경 위에서 흰색 구멍이 뚫리지 않도록 보장합니다.

#### `-dUseCIEColor=true`

CIE 기반 색상 공간을 사용합니다.
별색(Spot Color)이나 RGB 데이터가 포함된 PDF라도 색상 변환과 오버프린트 계산이 더 안정적으로 이루어집니다.

#### `-dNOPAUSE -dBATCH -dNOSAFER`

`-dNOPAUSE`: 페이지별로 대화형 일시정지를 하지 않습니다.
`-dBATCH`: 처리 후 Ghostscript를 종료합니다.
`-dNOSAFER`: 파일 시스템 접근 제한을 해제합니다. ICC 프로파일과 PDF 파일을 자유롭게 읽어야 하므로 필요합니다.

#### `-dTrapX=4` / `-dTrapY=4` (Captrap 자동 트래핑)

**트래핑(Trapping)이란?**

오프셋 인쇄에서 CMYK 4색 판이 각각 별도의 판에 분판되어 순차적으로 인쇄됩니다. 이때 각 판의 정렬(Registration, 핀 맞춤)이 완벽하지 않으면, 인접한 색상 경계에서 미세한 어긋남이 발생합니다. 이 어긋남으로 인해 **흰 틈(White Gap)** 이나 **색이 틀어져 보이는 현상(Misregistration)** 이 발생합니다. 고속 웹 오프셋 윤전기(15,000~70,000부/시간)에서는 종이의 수축/팽창, 기계 진동, 판 장착 공차 등으로 인해 ±0.1~0.2mm 정도의 핀 어긋남이 항상 발생합니다.

트래핑은 이 어긋남을 사전에 보정하기 위해, 인접 색상 경계에서 **밝은 잉크가 어두운 잉크 방향으로 약간 퍼지도록(겹치도록)** 미리 팽창시키는 기법입니다. 인쇄 후 핀이 약간 어긋나도 겹침 영역(Trap)이 흰 틈을 메워주어 눈에 띄지 않게 됩니다.

```
정상 정렬                    핀 어긋남 (트래핑 없음)         트래핑 적용 후
┌──────────┐                ┌──────────┐                  ┌──────────┐
│  Cyan    │                │  Cyan    │                  │  Cyan    │
│ ░░░░░░░░ │                │ ░░░░░░░░ │                  │ ░░░░░░░░ │
│          │                │          │ ← 흰 틈          │ ░░░░░░░░ │ ← 겹침(Trap)
│          │                │          │                  │ Magenta  │
│ Magenta  │                │ Magenta  │                  │ ████     │
│ ████████ │                │ ████████ │                  │ ████████ │
└──────────┘                └──────────┘                  └──────────┘
Cyan과 Magenta가                미세 어긋남으로              경계에서 Cyan이
정확히 맞물림                    흰 틈 발생                   약간 확장되어 겹침
```

트랩 폭은 인쇄 방식과 용지에 따라 다릅니다:

| 인쇄 방식         | 표준 트랩 폭   | 비고                              |
| ----------------- | -------------- | --------------------------------- |
| 웹 오프셋 신문    | 0.10~0.15mm    | 고속 인쇄, 갱지 흡수율 높음        |
| 시트오프셋 상업   | 0.05~0.08mm    | 정밀도 높음, 코트지                |
| 플렉소            | 0.15~0.25mm    | 큰 어긋남, 높은 트랩 필요           |

**현재 구현에서의 트래핑**

Ghostscript 내장 비트맵 트래핑 엔진(Captrap)의 최대 X/Y 오프셋을 픽셀 단위로 지정합니다.
`tiffsep`, `tiffscaled32`, `psdcmyk` 장치에서 사용 가능하며, 렌더링된 비트맵의 각 픽셀 주변 `±TrapX` × `±TrapY` 영역을 검사하여 밝은 잉크가 어두운 잉크 방향으로 퍼지도록 트랩을 생성합니다.

- **신문 100 LPI 표준 트랩 폭**: 0.15mm (웹 오프셋 신문용)
- **1200 DPI 변환**: 0.15mm ≈ 7.1px. TrapX/TrapY는 트랩 폭의 절반이므로 4px 지정 시 실제 트랩 폭 ≈ 0.17mm (약간 보수적)
- **검증 임계값 (고정)**: `shadow_here` = `min_v < 0.8 * v && min_v < v - 16`, `trap_here` = `v < 0.8 * max_v` (0~255 스케일, 소스 코드에 고정)

**활성화 조건**: Ghostscript가 `ENABLE_TRAPPING` 매크로로 빌드되어야 합니다.
배포판 기본 패키지는 트래핑 특허 리스크 회피를 위해 이 코드를 제외하고 빌드하는 경우가 많습니다.
활성화 여부 확인 방법은 4.5절 참조.

**한계 (상용 RIP 대비 약점)**:

Captrap은 래스터(비트맵) 트래핑만 지원합니다. 상용 RIP(Harlequin TrapPro, Kodak Prinergy PDF Trapper 등)와 비교한 구체적 약점은 다음과 같습니다.

| 항목              | 상용 RIP                                   | 본 구현체 (Captrap)                           |
| ----------------- | ------------------------------------------ | --------------------------------------------- |
| 트랩 방식          | 벡터 + 래스터 하이브리드                     | 래스터(비트맵)만                               |
| 트랩 폭 튜닝       | 인쇄기별 0.05~0.1mm 단위 튜닝 가능             | 0.17mm 고정 (1200 DPI 기준 TrapX/Y=4px)         |
| 임계값             | 설정 가능 (색상쌍별, 인쇄기별)                | 소스 코드 고정 (`0.8 × 비율`, `-16`)             |
| 슬라이딩 트랩      | 지원 (그라데이션 경계에서 점진적 트랩)         | 미지원                                         |
| 트랩 색 감소       | 0~100% 설정 가능 (과도한 잉키 방지)           | 미지원                                         |
| 벡터 트랩 정밀도   | 객체 경계를 벡터 수준에서 정확히 계산          | 렌더링된 비트맵 픽셀 단위로만 판단 (픽셀 경계 정렬) |
| 색상쌍별 규칙      | C-M, M-Y 등 색상 조합별로 다른 트랩 설정 가능   | 모든 색상 경계에 동일 규칙 적용                   |
| 잉크 확산 시뮬레이션 | 인쇄기 잉키 특성을 시뮬레이션하여 최적 트랩 생성 | 단순 밝기 비교만 수행                            |

임계값이 소스 코드에 고정되어 있어 신문용지의 26% 도트 게인 등 환경 특성에 맞춘 튜닝이 불가능합니다. 하지만 K100 텍스트/객체는 `-dBlackText=true`/`-dKPreserve=2`/`-dOverprint=/enable`/`-dOPM=1`으로 이미 보호되어 있으므로, Captrap은 C/M/Y 경계 보완에만 집중하면 되며, 신문 용지의 26% 도트 게인이 작은 갭을 자체 보완하므로 과도한 트랩은 불필요합니다. 없는 것보다 훨씬 효과적입니다.

#### `-c "<< /TrapOrder [3 1 0 2] >> setpagedevice"` (잉크 처리 순서)

Captrap이 각 CMYK 채널을 처리하는 순서를 지정합니다. 인덱스: `0=C, 1=M, 2=Y, 3=K`.
`[3 1 0 2]` = K → M → C → Y 순서 (어두운 색 → 밝은 색).
밝은 잉크가 어두운 잉크 방향으로 퍼지도록 트랩을 생성할 때, 어두운 잉크를 먼저 처리해 기준점으로 삼습니다.
별색(Spot Color)이 있는 경우 배열 뒤에 밝은 순서대로 인덱스를 추가합니다.

### 4.4 Step 1에서 생성되는 데이터

1페이지 입력 기준으로 5개의 TIFF 파일이 생성됩니다.
이 중 4개의 분판 파일은 Step 2로 넘어가고, 합성 파일 `temp_plate.tif`는 Step 2에서 이미지 크기를 측정하는 용도로만 사용됩니다.

### 4.5 Captrap 빌드 활성화 확인 방법

Ghostscript 배포판 패키지는 트래핑 특허 리스크 회피를 위해 `ENABLE_TRAPPING` 없이 빌드하는 경우가 있습니다.
활성화 여부는 다음 순서로 확인합니다.

#### 4.5.1 심볼 검사 (가장 결정적)

`libgs.so` 에 `claptrap` 심볼이 컴파일되어 있는지 확인합니다.

```bash
# 실제 코드는 /usr/bin/gs 가 아닌 libgs.so 에 있음
strings /usr/lib/libgs.so.10 | grep -i -E "claptrap|trap_here|shadow_here"
```

`ClapTrap`, `liner_claptrap`, `ClapTrap linebuf` 등이 출력되면 트래핑 코드가 컴파일된 것입니다.

#### 4.5.2 파라미터 검증 에러 유도

음수 TrapX 를 전달하여 검증 로직이 살아 있는지 확인합니다.

```bash
gs -sDEVICE=tiffsep -dTrapX=-1 -dTrapY=-1 -o /tmp/test.tif -c "showpage"
```

- **활성화 빌드**: `Unrecoverable error: rangecheck in .putdeviceprops` 에러 발생
  (`claptrap.c` 의 `Trapping range must be >= 0` 검증이 실행됨)
- **비활성화 빌드**: 에러 없이 종료 (TrapX 파라미터가 알 수 없는 값으로 조용히 무시됨)

#### 4.5.3 특허 리스크

Artifex 공식 문서에 명시된 경고:

> *"Trapping is a technology area encumbered by many patents. You bear full responsibility for choosing to build with ENABLE_TRAPPING."*

1990년대 트래핑 특허(Xerox, Adobe, Scitex 등) 대부분 20년 만료 시점이 지났으나,
한국 내 적용 가능성은 법무 검토 후 결정해야 합니다.

---

## 5. Step 2: RAW 데이터 추출

### 5.1 ImageMagick 변환

각 분판 TIFF 파일을 헤더가 없는 8-bit 흑백 raw 데이터로 변환합니다.
`@paper-gen/imaging` 패키지의 `tiffToGrayRaw()` 함수를 사용합니다.

```typescript
import { tiffToGrayRaw } from '@paper-gen/imaging';

await tiffToGrayRaw(src, dst);
// 내부적으로 `magick "${src}" -depth 8 gray:"${dst}"` 실행
```

`-depth 8`은 각 픽셀을 1바이트(0~255) 그레이스케일로 출력하도록 지정합니다.
`gray:` 프리픽스는 TIFF 헤더 없이 순수 픽셀 데이터만 출력하게 합니다.

### 5.2 처리 로직

```typescript
import { tiffToGrayRaw } from '@paper-gen/imaging';

for (const plate of mode.plates) {
  const src = mode.getPlateSrc(workDir, plate);
  const dst = join(workDir, `temp_plate_${plate.name}.gray`);
  try {
    await tiffToGrayRaw(src, dst);
    if (mode.deleteSrcAfterExtract) {
      await unlink(src).catch(() => {});
    }
  } catch {
    await execAsync(`touch "${dst}"`);
  }
}
```

CMYK 모드(`deleteSrcAfterExtract: true`)에서는 추출 후 원본 분판 TIFF를 삭제하여 디스크 공간을 절약합니다. GRAY 모드(`deleteSrcAfterExtract: false`)에서는 원본을 남겨둡니다 — `getTiffDimensions()`가 Step 3에서 이 파일의 크기를 측정해야 하기 때문입니다.

해당 색상 정보가 PDF에 없어서 분판 파일이 존재하지 않을 경우, 예외를 catch하고 0바이트 파일을 생성합니다.
이는 후속 스크리닝 단계에서 누락된 색상 판으로 인해 파이프라인이 중단되는 것을 방지합니다.
Step 3에서는 0바이트 파일을 검사하여 실제 처리를 건너뜁니다.

### 5.3 RAW 데이터 형식

| 항목 | 값 |
|------|-----|
| 파일 확장자 | `.gray` |
| 헤더 | 없음 |
| 채널 수 | 1 (grayscale) |
| 비트 깊이 | 8-bit |
| 픽셀 값 | 0 = 흰 종이, 255 = 최대 잉크 |
| 스캔 방향 | top-down (왼쪽 위부터 오른쪽 아래로) |

---

## 6. Step 3: 망점 처리 (Halftoning / Screening)

### 6.1 이미지 크기 측정

Step 2에서 CMYK 모드는 합성 파일 `temp_plate.tif`가 삭제되지 않고 남겨둡니다(`deleteSrcAfterExtract: false`).
GRAY 모드는 원본 `temp_plate.tif` 자체가 분판이므로 그대로 남습니다.
이 파일을 기준으로 최종 출력물의 픽셀 크기를 측정합니다.

`@paper-gen/imaging` 패키지의 `getTiffDimensions()` 함수를 사용합니다.

```typescript
import { getTiffDimensions } from '@paper-gen/imaging';

const { width, height } = await getTiffDimensions(join(workDir, 'temp_plate.tif'));
// 내부적으로 `magick identify -format "%w %h" "temp_plate.tif"` 실행
```

측정된 `width`와 `height`는 Step 3의 Ghostscript 인자 `-g${width}x${height}`와 PostScript 코드의 `ImageMatrix`에 사용됩니다.

### 6.2 실행 명령어

Cyan 판을 예로 들면 다음과 같습니다 (rational-tangent 모드, 74.74° / 105.2 LPI).

```bash
gs \
  -sDEVICE=tiffg4 \
  -sOutputFile="output_Cyan.tif" \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -g${WIDTH}x${HEIGHT} \
  -c "<</HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction { ... } >> sethalftone

      /ViewImage {
         /f exch (r) file def
         /imgWidth ${WIDTH} def
         /imgHeight ${HEIGHT} def

         currentpagedevice /PageSize get aload pop scale

         10 dict begin
           /ImageType 1 def
           /Width imgWidth def
           /Height imgHeight def
           /BitsPerComponent 8 def

           /Decode [0 1] def

           /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def

           /DataSource f def
           currentdict
         end

         image
         f closefile
         showpage
      } def" \
  -c "(temp_plate_Cyan.gray) ViewImage"
```

### 6.3 tiffg4 장치

`-sDEVICE=tiffg4`는 CCITT Group 4 Fax Encoding 압축을 사용하는 1-bit TIFF 장치입니다.
라인 아트와 망점 이미지에 적합하며, 파일 크기는 작고 출력 호환성이 높습니다.

### 6.4 `-g${WIDTH}x${HEIGHT}`

출력 페이지의 픽셀 크기를 고정합니다.
이 값은 `magick identify`로 측정한 contone 이미지의 크기와 동일해야 합니다.
화면 물리 크기는 `-r1200`에 의해 자동 계산됩니다.

### 6.5 PostScript halftone 코드 전체

```postscript
<</HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction
  { abs exch abs 2 copy add 1 gt
    { 1 sub dup mul exch 1 sub dup mul add 1 sub }
    { dup mul exch dup mul add 1 exch sub }
    ifelse } >> sethalftone

/ViewImage {
   /f exch (r) file def
   /imgWidth WIDTH def
   /imgHeight HEIGHT def

   currentpagedevice /PageSize get aload pop scale

   10 dict begin
     /ImageType 1 def
     /Width imgWidth def
     /Height imgHeight def
     /BitsPerComponent 8 def

     /Decode [0 1] def

     /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def

     /DataSource f def
     currentdict
   end

   image
   f closefile
   showpage
} def
```

이 코드는 반드시 그대로 사용해야 합니다.
역사적으로 여러 차례 실험과 디버깅을 거쳐 검증된 코드이며, 개별 인자를 변경하면 망점 반전, 스케일 오차, 모아레 등 치명적인 품질 문제가 발생할 수 있습니다.

### 6.6 PostScript 코드 줄별 설명

#### `<< /HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction { ... } >> sethalftone`

현재 그래픽 상태에 halftone을 설정합니다 (rational-tangent 모드, Cyan 판 기준).

- `HalftoneType 1`: AM(Amplitude Modulated) 스크리닝 방식. 전통적인 망점 스크리닝입니다.
- `Frequency 105.2`: 105.2 LPI(Line Per Inch). 1200 DPI에서 11×3 셀 사용 시 주파수. 판별로 최적화됩니다 (6.7.2절 참조).
- `Angle 74.74`: Cyan 판의 망점 각도. atan(11/3) = 74.74°로 유리 탄젠트 정확 각도. fixed 모드에서는 75°를 사용하나 Ghostscript 반올림 오차가 발생합니다.
- `SpotFunction { ... }`: 망점의 모양을 결정하는 함수입니다.

#### SpotFunction 분해

```postscript
{ abs exch abs 2 copy add 1 gt
  { 1 sub dup mul exch 1 sub dup mul add 1 sub }
  { dup mul exch dup mul add 1 exch sub }
  ifelse }
```

이 함수는 Euclidean Dot(유클리드 망점) 함수입니다.

1. `abs exch abs`: 스택에 있는 x, y 좌표를 모두 절대값으로 만듭니다.
2. `2 copy add 1 gt`: x + y가 1보다 큰지 판단합니다.
3. `1 sub dup mul exch 1 sub dup mul add 1 sub`: x + y > 1일 때, (1-x)^2 + (1-y)^2 - 1 형태로 계산합니다.
4. `dup mul exch dup mul add 1 exch sub`: x + y <= 1일 때, x^2 + y^2를 1에서 뺍니다.

결과적으로 0% 농도에서는 작은 원, 50% 농도에서는 사각형, 100% 농도에서는 반전된 원 형태로 망점이 성장합니다.
이 모양은 신문 인쇄에서 잉크 뭉침(Dot Gain) 현상을 자연스럽게 처리하는 데 적합합니다.

#### `/ViewImage { ... } def`

`ViewImage`라는 사용자 정의 PostScript 함수를 정의합니다.
이 함수는 파일 경로를 스택에서 받아 raw 이미지 데이터를 읽고, 화면에 그린 뒤 `showpage`로 저장합니다.

#### `/f exch (r) file def`

스택 맨 위의 문자열(파일 경로)을 파일 객체로 엽니다.
`(r)`은 읽기 모드를 의미합니다.

#### `/imgWidth WIDTH def` / `/imgHeight HEIGHT def`

이미지의 너비와 높이를 PostScript 변수로 저장합니다.
실제 코드에서는 `${WIDTH}`와 `${HEIGHT}` 값이 템플릿 치환됩니다.

#### `currentpagedevice /PageSize get aload pop scale`

현재 페이지 장치의 PageSize(물리 크기, 포인트 단위)를 스택에 펼치고, 그 크기만큼 좌표계를 확대합니다.
이렇게 하면 이후 그려지는 이미지가 페이지 전체에 맞춰집니다.

#### `10 dict begin ... end`

이미지 딕셔너리(Image Dictionary)를 생성합니다.
`image` 연산자가 필요로 하는 모든 속성을 포함합니다.

#### `/ImageType 1 def`

PostScript의 Type 1 sampled image를 사용한다고 선언합니다.

#### `/Width imgWidth def` / `/Height imgHeight def`

이미지의 픽셀 크기를 지정합니다.

#### `/BitsPerComponent 8 def`

원본 raw 데이터가 픽셀당 8-bit임을 알립니다.

#### `/Decode [0 1] def`

입력 값 0을 0(흰색/종이), 255를 1(검정/잉크)으로 매핑합니다.

이 매핑은 tiffsep 분판 데이터가 0=흰 종이, 255=잉크 농도를 표현한다는 사실과 일치합니다.
과거 실험에서 `Decode [1 0]`으로 변경하면 흑백이 반전되거나 백지만 출력되는 문제가 있었습니다.
따라서 이 값은 `[0 1]`로 고정합니다.

#### `/ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def`

이미지 좌표계를 출력 좌표계로 변환하는 3x3 행렬입니다.

```text
[  imgWidth   0        0  ]
[  0          -imgHeight imgHeight  ]
```

PostScript 이미지 좌표계는 원래 왼쪽 아래가 원점이고 y축이 위로 향합니다.
하지만 raw 데이터는 보통 top-down으로 저장되므로, y축을 뒤집어야 올바른 방향으로 출력됩니다.
`0 imgHeight neg 0 imgHeight` 부분이 바로 이 뒤집기를 수행합니다.

#### `/DataSource f def`

이미지 데이터의 출처를 앞서 열은 raw 파일 `f`로 지정합니다.

#### `currentdict`

현재 딕셔너리를 스택에 올립니다.
이 딕셔너리가 `image` 연산자의 인자가 됩니다.

#### `image`

Type 1 sampled image를 현재 좌표계에 따라 렌더링합니다.
설정된 halftone이 적용되어 1-bit로 변환됩니다.

#### `f closefile`

raw 파일을 닫습니다.

#### `showpage`

현재 페이지를 출력 장치(tiffg4)에 기록합니다.
이 시점에 실제 1-bit TIFF 파일이 생성됩니다.

### 6.7 CMYK 스크리닝 각도

**모아레(Moiré)란?**

오프셋 인쇄에서 CMYK 4색의 망점(Halftone Dot)이 겹쳐 인쇄될 때, 각 판의 망점 각도가 서로 간섭을 일으켜 **물결무늬나 체크무늬 같은 바람직하지 않은 패턴** 이 나타나는 현상을 모아레(Moiré)라고 합니다. 모아레는 두 개 이상의 규칙적인 패턴이 겹칠 때 발생하는 공간적 알리아싱 현상으로, 망점 각도 차이가 너무 작거나 주파수가 같을 때 특히 심하게 발생합니다.

```
정상 스크리닝 (각도 차 30°)          모아레 발생 (각도 차 15° 이하)
┌──────────────┐                   ┌──────────────┐
│  ░░  ░░  ░░  │                   │  ◊◊◊◊◊◊◊◊◊  │
│  ░░  ░░  ░░  │                   │  ◊◊◊◊◊◊◊◊◊  │ ← 물결무늬
│  ░░  ░░  ░░  │                   │  ◊◊◊◊◊◊◊◊◊  │   패턴 발생
│  4색 망점이 균일하게 분산          │  각도가 가까워 망점이 겹침     │
└──────────────┘                   └──────────────┘
```

모아레를 억제하기 위한 핵심 원칙:

1. **각도 분산**: 4색 판의 망점 각도를 30° 간격으로 분산 (C=75°, M=45°, Y=0°, K=15°). 각도 차이가 클수록 모아레 가시 주파수가 높아져 눈에 덜 보입니다.
2. **주파수 분산**: Yellow는 시각적으로 둔감하므로 주파수를 약간 오프셋(+8%)하여 다른 판과 주파수를 다르게 합니다.
3. **로제트 패턴**: 각도가 정확히 30° 간격이면 망점이 아름다운 꽃잎 모양(로제트) 패턴을 형성하여 모아레가 가장 억제됩니다. 각도가 정확하지 않으면 로제트가 깨지면서 모아레가 가시화됩니다.

**AM 스크리닝 vs FM 스크리닝**:

- **AM(Amplitude Modulated)**: 망점의 크기(진하기)만 변화하고 간격은 일정. 전통적 방식. 모아레 발생 리스크가 있지만, 망점 형상과 각도 제어로 억제 가능. 본 시스템이 사용하는 방식.
- **FM(Frequency Modulated)**: 망점의 크기는 일정하고 간격(위치)을 무작위로 변화. 모아레가 원천 발생하지 않지만, 도트 게인 제어가 어렵고 신문용지(갱지)의 높은 흡수율에서는 작은 망점이 뭉쳐서 톤 손실이 발생. 상용 RIP에서 주로 사용.

**현재 구현에서의 모아레 억제**

이 시스템은 두 가지 스크리닝 모드를 지원하며, `tiff.ts`의 `SCREENING_MODE` 상수로 전환합니다.
기본값은 `rational-tangent` (모아레 억제 최적화).

#### 6.7.1 fixed 모드 (고정 각도 + 단일 주파수)

전통적 AM 스크리닝. 모든 판에 동일 주파수 100 LPI 적용.

| 색상 | 각도    | 주파수 | 설명                                              |
| ---- | ------- | ------ | ------------------------------------------------- |
| C    | 75°     | 100 LPI |                                                   |
| M    | 45°     | 100 LPI |                                                   |
| Y    | 0°      | 100 LPI | 노랑은 시각적으로 둔감하므로 모아레가 잘 보이지 않습니다. |
| K    | 15°     | 100 LPI | 텍스트가 있는 먹판은 각도를 낮춰 모아레를 최소화합니다. |

**한계**: 15°와 75°는 무리수 탄젠트(tan 15° = 2−√3)를 가지므로, Ghostscript가 가장 가까운 유리 분수로 반올림합니다 (예: 15° → 18.435° = atan 1/3). 최대 3.4° 오차가 발생하여 로제트 패턴이 불안정해지고 모아레 가시성이 증가합니다.

#### 6.7.2 rational-tangent 모드 (유리 탄젠트 정확 각도 + 판별 최적화 주파수)

`atan(h/w)`로 디지털 격자에서 반올림 없이 정확히 구현 가능한 각도 사용. 1200 DPI 기준.

| 색상 | 각도              | 주파수       | 셀 크기 | 계조 수 | 비고                                  |
| ---- | ----------------- | ------------ | ------- | ------- | ------------------------------------- |
| C    | 74.74° (atan 11/3) | 105.2 LPI    | 11×3    | 130     |                                       |
| M    | 45.0° (atan 1/1)   | 106.07 LPI   | 8×8     | 128     | 45°는 정확히 유리 탄젠트              |
| Y    | 0.0°               | 108.0 LPI    | 12×1    | 145     | 주파수 +8% 오프셋 (Yellow 모아레 억제)  |
| K    | 15.26° (atan 3/11) | 105.2 LPI    | 11×3    | 130     |                                       |

**모아레 억제 원리**:
1. **반올림 오차 제거**: 15° → 15.26° (오차 0.26°), 75° → 74.74° (오차 0.26°). fixed 모드의 최대 3.4° 오차 대비 13배 감소.
2. **Yellow 주파수 오프셋**: Y를 108 LPI로 C/M/K(105.2)와 주파수 분산. Yellow 모아레의 가시 주파수를 가시 영역 밖으로 밀어냄.
3. **로제트 안정화**: 모든 각도가 디지털 격자에서 정확히 구현되어 로제트 패턴이 안정적.

ISO 12647-3 신문 스크리닝 권장 방식입니다.

**한계 (상용 RIP 대비 약점)**:

rational-tangent 모드는 AM 스크리닝의 근본 한계를 최소화하지만 원천 해결하지는 못합니다. 상용 RIP과 비교한 구체적 약점은 다음과 같습니다.

| 항목              | 상용 RIP                                          | 본 구현체 (rational-tangent)                  |
| ----------------- | ------------------------------------------------- | --------------------------------------------- |
| 스크리닝 방식      | FM/하이브리드 스크리닝 지원 (모아레 원천 차단)       | AM 스크리닝만 (로제트 패턴 잔존)                 |
| 도트 형상 제어     | 독자 알고리즘(HPS, HDS 등)으로 중간 톤 도트 게인 최소화 | Euclidean dot 고정 (타원형 도트 미지원)         |
| 가변 스크리닝      | 영역별로 다른 LPI/각도 적용 가능                    | 판별 최적화 주파수(105.2~108 LPI)만 지원, 영역별 가변 불가 |
| 도트 게인 보정     | RIP 자체 보정 곡선(Dot Gain Curve) 내장              | 별도 보정 없음 (ICC 프로파일 TRC에 의존)         |
| 모아레 잔존 여부   | FM 스크리닝 시 모아레 원천 차단                      | AM의 근본 한계로 로제트 패턴 잔존, 각도 정밀화로 가시성만 감소 |

본 시스템은 AM 스크리닝만 지원하므로 **로제트 패턴 자체는 잔존**합니다. rational-tangent 모드는 각도를 정확히 구현하여 로제트가 깨지는 것을 방지하고 모아레 가시성을 감소시키지만, 상용 RIP의 FM(Frequency Modulated) 스크리닝처럼 모아레를 **원천 차단**하지는 못합니다. 다만 신문용지(갱지)에서는 FM 스크리닝의 작은 망점이 잉크 흡수로 인해 뭉쳐 톤 손실이 발생하므로, AM 스크리닝이 신문 인쇄에 더 적합한 선택이기도 합니다.

> **참고**: rational-tangent 모드는 Euclidean dot을 그대로 사용합니다. 타원형 도트(ISO 12647-3 권장, 50% 톤 점프 완화)는 향후 추가 예정.

### 6.8 스크리닝 모드 전환

`tiff.ts`의 상수 한 줄로 전환:

```typescript
const SCREENING_MODE: ScreeningMode = 'rational-tangent'; // 기본 (모아레 억제)
const SCREENING_MODE: ScreeningMode = 'fixed';            // 고정 각도 (레거시 호환)
```

`processPlate`는 `SCREENING_MODE`에 따라 각 판의 `angle`/`rtAngle`과 `TIFF_LPI`/`rtFrequency` 중 선택하여 PostScript `/Angle`과 `/Frequency`에 주입합니다. Step 3 로그에 `screeningMode`가 기록됩니다.

---

## 7. ICC 프로파일과 색상 관리

### 7.1 WAN-IFRAnewspaper26v5.icc

사용하는 ICC 프로파일은 `apps/pdf-gen/icc/WAN-IFRAnewspaper26v5.icc`에 위치합니다.
이 프로파일은 WAN-IFRA(World Association of News Publishers)가 제공하는 신문 인쇄 표준입니다.

신문 용지는 잉크 흡수율이 높고 도트 게인(Dot Gain)이 심하기 때문에, 일반 상업 인쇄용 ICC 프로파일(예: ISO Coated v2)을 사용하면 잉크 총량이 과다해지고 색이 탁해집니다.
WAN-IFRA 신문 프로파일은 잉크 총량(TAC, Total Area Coverage)을 신문 용지가 견딜 수 있는 약 240~260% 수준으로 자동 제한합니다.

### 7.2 프로파일 적용 위치

```bash
-sDefaultCMYKProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc"
-sOutputICCProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc"
```

- `sDefaultCMYKProfile`: 입력 PDF의 CMYK 데이터에 적용될 기본 프로파일입니다.
- `sOutputICCProfile`: 최종 출력 장치의 색상 공간을 정의합니다.

두 값을 동일한 프로파일로 설정하면 입력과 출력이 같은 색상 공간을 사용하며, 색상 변환 과정에서 의도치 않은 색상 왜곡을 줄일 수 있습니다.

### 7.3 렌더링 의도

`-dRenderIntent=1`은 Relative Colorimetric을 의미합니다.
이는 원본 색상의 상대적 밝기와 채도 관계를 최대한 보존하면서 CMYK 색역으로 맵핑합니다.

| RenderIntent 값 | 의미 |
|----------------|------|
| 0 | Perceptual |
| 1 | Relative Colorimetric |
| 2 | Saturation |
| 3 | Absolute Colorimetric |

신문 인쇄에서는 Relative Colorimetric이 가장 무난한 선택입니다.

---

## 8. 출력 파일명 및 저장 규칙

### 8.1 OutputTarget 파싱

`tiffTarget`은 다음 형태의 JSON 객체입니다.

```json
{
  "type": "LOCAL",
  "filename": "..."
}
```

`parseOutputTarget` 함수는 이 객체를 검증하여 `{ type, filename }` 형태로 반환합니다.
현재 LOCAL만 구현되어 있고, FTP는 로그만 남기고 처리를 건너뜁니다.

### 8.2 파일명 템플릿

`buildFilename` 함수는 템플릿 문자열의 매직 키를 치환합니다.

| 키 | 치환값 |
|-----|--------|
| `%YYYY` | 발행년 (4자리) |
| `%MM` | 발행월 (2자리) |
| `%DD` | 발행일 (2자리) |
| `%M` | 매체 ID (2자리) |
| `%P` | 면 번호 (2자리) |
| `%A` | 광고지역 코드 |
| `%R` | 지역 코드 |
| `%E` | 판 ID (2자리) |
| `%S` | 섹션 코드 |

예시:

```text
템플릿: %YYYY%MM%DD_%E%S%R%M_%P
결과:   20250801_01A01SE_05
```

### 8.3 최종 파일명과 경로

각 판별로 짧은 색상 코드(C/M/Y/K)를 뒤에 붙입니다.

```text
{baseFilename}_{C/M/Y/K}.tif
```

저장 경로는 다음과 같습니다.

```text
output/{companyUid}/tiff/{filename}_{C}.tif
```

실제 저장은 `@paper-gen/storage`의 `writeRaw` 메서드를 통해 이루어집니다.

### 8.4 임시 파일 정리

작업이 끝나면 다음 임시 파일들이 삭제됩니다.

- `workDir` 디렉토리 전체
- 각 판별 임시 출력 TIFF 파일

`enableTiff`가 false이거나, 출력 타겟이 FTP인 경우에는 최종 저장을 수행하지 않지만, 임시 파일 정리는 동일하게 진행됩니다.

---

## 9. 오류 처리 전략

### 9.1 단계별 오류

| 단계 | 가능한 오류 | 처리 방식 |
|------|------------|----------|
| PrintControl 조회 | 없음 | `null`일 경우 30초 대기 후 재시도 |
| 상태 업데이트 | 낙관적 락 충돌 | 예외 발생, 후속 catch에서 `ERROR` 처리 |
| press-PDF 읽기 | 파일 없음 | 예외 발생, `ERROR` 처리 |
| Step 1: tiffsep | Ghostscript 오류 | 예외 발생, `ERROR` 처리 |
| Step 2: RAW 추출 | 색상 판 누락 | 빈 `.gray` 파일 생성, 계속 진행 |
| Step 3: tiffg4 | Ghostscript 오류 | `Promise.all`로 묶여 있어 전체 실패, `ERROR` 처리 |
| 크기 측정 | 0x0 결과 | 명시적 `throw` |
| 출력 저장 | storage 오류 | 예외 발생, `ERROR` 처리 |

### 9.2 상태 전이 실패

`updateStatusWithError`는 `ERROR` 상태 업데이트를 시도합니다.
낙관적 락 충돌로 인해 상태 업데이트 자체가 실패할 경우, 별도의 `try/catch` 안에서 로깅만 수행하고 루프를 계속합니다.

### 9.3 재시도 정책

현재 `runTiff` 루프는 작업 실패 시 즉시 `ERROR` 상태로 마킹하고 다음 작업으로 넘어갑니다.
별도의 자동 재시도 로직은 없습니다.
운영자가 `ERROR` 상태를 수동으로 초기화하거나, 별도의 재처리 큐를 통해 재시도해야 합니다.

---

## 10. 성능 고려 사항

### 10.1 병렬 판 처리

Step 3의 4개 판은 `Promise.all`을 통해 동시에 처리됩니다.
`SCREENING_MODE`에 따라 각 판의 각도와 주파수를 선택하여 `processPlate`에 전달합니다.

```typescript
await Promise.all(
  mode.plates.map((p) => {
    const angle = SCREENING_MODE === 'rational-tangent' ? p.rtAngle : p.angle;
    const frequency = SCREENING_MODE === 'rational-tangent' ? p.rtFrequency : TIFF_LPI;
    return processPlate(p.name, angle, frequency, workDir, width, height, tempOutputPrefix);
  }),
);
```

`processPlate`는 `frequency` 파라미터를 받아 PostScript `/Frequency`에 주입합니다.
`fixed` 모드에서는 모든 판이 동일한 `TIFF_LPI`(100 LPI)를 사용하고,
`rational-tangent` 모드에서는 판별 최적화 주파수(`rtFrequency`)를 사용합니다.

### 10.2 I/O 및 메모리

- 1200 DPI, A2 규격 기준으로 contone TIFF는 장당 수십 MB에서 수백 MB 수준입니다.
- 작업 디렉토리는 `getTempDir()`로 얻은 시스템 임시 디렉토리 아래에 생성됩니다.
- 병렬 처리 시 4개의 Ghostscript 프로세스가 동시에 메모리를 사용하므로, 최소 수 GB의 여유 RAM이 권장됩니다.

### 10.3 디스크 공간

임시 contone TIFF와 raw 파일이 작업 중에 모두 존재합니다.
작업량이 많은 경우 임시 디렉토리의 디스크 공간을 모니터링해야 합니다.

### 10.4 압축 선택

Step 1에서 LZW 압축을 사용합니다.
무손실이면서도 TIFF 분판 파일의 용량을 크게 줄일 수 있습니다.
Step 2에서 raw로 추출하면 헤더와 압축이 모두 제거되므로, Step 3의 입력은 압축 해제된 순수 픽셀 데이터입니다.

### 10.5 ImageMagick vs Ghostscript 직접 로딩

초기 실험에서는 `magick ... ps:- | gs ...` 파이프 방식을 사용했습니다.
이 방식은 1GB 이상의 고해상도 이미지를 PostScript 텍스트 스트림으로 변환하여 CPU 부하가 크고 느립니다.

현재 구현은 `@paper-gen/imaging` 패키지의 `tiffToGrayRaw()`로 TIFF에서 raw만 추출한 뒤, Ghostscript가 raw 파일을 직접 읽도록 합니다.
`tiffToGrayRaw()`는 내부적으로 ImageMagick `magick` CLI를 사용하지만, TIFF 헤더 제거만 수행하므로 파이프 방식보다 훨씬 빠르고 안정적입니다.
이미지 크기 측정도 `getTiffDimensions()` 함수를 통해 일관되게 처리합니다.

---

## 11. 데이터 흐름 다이어그램

```
+----------------------------------------------------+
|                PrintControl (status: TIFF)        |
+----------------------------------------------------+
                         |
                         v
+----------------------------------------------------+
|  fetchPrintControl('TIFF')                         |
|  -> oldest row by pressedAt                         |
+----------------------------------------------------+
                         |
                         v
+----------------------------------------------------+
|  updateStatus(uid, 'TIFF_GEN', version)            |
+----------------------------------------------------+
                         |
                         v
+----------------------------------------------------+
|  press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf |
|  (read via storage.getPath)                         |
+----------------------------------------------------+
                         |
                         v
+----------------------------------------------------+
|  Step 1: gs tiffsep                                 |
|  - 1200 DPI                                         |
|  - WAN-IFRAnewspaper26v5.icc                        |
|  - Black overprint / OPM=1                         |
|  - Anti-aliasing OFF                                |
+----------------------------------------------------+
                         |
           +-------------+-------------+-------------+
           |             |             |             |
           v             v             v             v
     +----------+ +----------+ +----------+ +----------+
     | (Cyan)   | |(Magenta) | |(Yellow)  | |(Black)  |
     | .tif     | | .tif     | | .tif     | | .tif     |
     +----------+ +----------+ +----------+ +----------+
           |             |             |             |
           v             v             v             v
      +----------+ +----------+ +----------+ +----------+
      | _C.gray  | | _M.gray  | | _Y.gray  | | _K.gray  |
      +----------+ +----------+ +----------+ +----------+
            |             |             |             |
            +-------------+-------------+-------------+
                          |
                          v
+----------------------------------------------------+
|  Step 3: gs tiffg4 (parallel via Promise.all)      |
|  - getTiffDimensions() for pixel size              |
|  - rational-tangent angles + optimized frequencies  |
|  - Euclidean dot spot function                      |
|  - 1-bit G4 TIFF                                    |
+----------------------------------------------------+
                         |
           +-------------+-------------+-------------+
           |             |             |             |
           v             v             v             v
     +----------+ +----------+ +----------+ +----------+
     | _C.tif   | | _M.tif   | | _Y.tif   | | _K.tif   |
     +----------+ +----------+ +----------+ +----------+
           |             |             |             |
           +-------------+-------------+-------------+
                         |
                         v
+----------------------------------------------------+
|  if enableTiff && LOCAL                             |
|  -> output/{companyUid}/tiff/{filename}_{C/M/Y/K}.tif|
+----------------------------------------------------+
                         |
                         v
+----------------------------------------------------+
|  updateStatus(uid, 'COMPLETE', version, { psAt })  |
+----------------------------------------------------+
```

---

## 12. 재현 가능한 최소 명령어 예시

다음은 개발자가 터미널에서 직접 실험해 볼 수 있는 명령어들입니다.

### 12.1 Step 1: 분판

```bash
INPUT=input.pdf
PROFILE=/abs/path/to/WAN-IFRAnewspaper26v5.icc
WORK_DIR=./tiff_work
mkdir -p "$WORK_DIR"

gs \
  -sDEVICE=tiffsep \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -dTextAlphaBits=1 \
  -dGraphicsAlphaBits=1 \
  -sCompression=lzw \
  -sDefaultCMYKProfile="$PROFILE" \
  -sOutputICCProfile="$PROFILE" \
  -dRenderIntent=1 \
  -dBlackText=true \
  -dKPreserve=2 \
  -dOverprint=/enable \
  -dOPM=1 \
  -dUseCIEColor=true \
  -dTrapX=4 -dTrapY=4 \
  -sOutputFile="${WORK_DIR}/temp_plate.tif" \
  -c "<< /TrapOrder [3 1 0 2] >> setpagedevice" \
  -f "$INPUT"
```

> Captrap(`-dTrapX`/`-dTrapY`)은 `ENABLE_TRAPPING` 활성화 빌드에서만 동작합니다. 비활성화 빌드에서는 무시됩니다 (4.5절 참조).

### 12.2 Step 2: RAW 추출

> 코드에서는 `@paper-gen/imaging`의 `tiffToGrayRaw()` 함수를 사용합니다.
> 아래는 동일한 동작을 수행하는 CLI 명령어입니다.

```bash
for COLOR in Cyan Magenta Yellow Black; do
  SRC="${WORK_DIR}/temp_plate(${COLOR}).tif"
  DST="${WORK_DIR}/temp_plate_${COLOR}.gray"
  if [ -f "$SRC" ]; then
    magick "$SRC" -depth 8 gray:"$DST"
    rm "$SRC"
  else
    touch "$DST"
  fi
done
```

### 12.3 Step 3: 망점 처리 (Cyan 예시, rational-tangent 모드)

> 코드에서는 `@paper-gen/imaging`의 `getTiffDimensions()` 함수로 픽셀 크기를 측정합니다.
> 아래는 동일한 동작을 수행하는 CLI 명령어입니다.

```bash
DIMENSIONS=$(magick identify -format "%w %h" "${WORK_DIR}/temp_plate.tif")
WIDTH=$(echo $DIMENSIONS | cut -d' ' -f1)
HEIGHT=$(echo $DIMENSIONS | cut -d' ' -f2)

DOT_SHAPE='{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul add 1 sub } { dup mul exch dup mul add 1 exch sub } ifelse }'

# rational-tangent 모드: Cyan = 74.74° (atan 11/3), 105.2 LPI
# fixed 모드로 전환하려면 /Frequency 100 /Angle 75 로 변경
gs \
  -sDEVICE=tiffg4 \
  -sOutputFile="output_Cyan.tif" \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -g${WIDTH}x${HEIGHT} \
  -c "<</HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction ${DOT_SHAPE} >> sethalftone

      /ViewImage {
         /f exch (r) file def
         /imgWidth ${WIDTH} def
         /imgHeight ${HEIGHT} def

         currentpagedevice /PageSize get aload pop scale

         10 dict begin
           /ImageType 1 def
           /Width imgWidth def
           /Height imgHeight def
           /BitsPerComponent 8 def
           /Decode [0 1] def
           /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def
           /DataSource f def
           currentdict
         end

         image
         f closefile
         showpage
      } def" \
  -c "(${WORK_DIR}/temp_plate_Cyan.gray) ViewImage"
```

---

## 13. 검수 체크리스트

생성된 TIFF를 인쇄소로 전송하기 전에 다음 항목을 확인합니다.

1. **먹글자 확인**: `filename_K.tif`에서만 검은 글씨가 보이고, `filename_C.tif`, `filename_M.tif`, `filename_Y.tif`에서는 글씨 자리가 비어 있어야 합니다.
2. **망점 확인**: TIFF를 100% 이상 확대했을 때 회색이 아니라 검은 점들의 모임으로 보여야 합니다.
3. **각도 확인**: Cyan과 Magenta 파일을 동시에 띄워놓고 확대했을 때 점들의 배열 각도가 서로 달라야 합니다.
4. **해상도 확인**: 파일의 DPI가 1200이고, 픽셀 크기가 원하는 인쇄 사이즈와 일치해야 합니다.
5. **용량 확인**: 1200 DPI G4 TIFF는 장당 수 MB에서 수십 MB 수준입니다. 비정상적으로 작은 파일은 생성 과정에서 누락이 있을 수 있습니다.

---

## 14. 한계와 주의사항

- **별색(Spot Color)**: `tiffsep`은 CMYK 외 별색을 별도 TIFF로 생성합니다. 현재 파이프라인은 C, M, Y, K만 처리하므로 별색 데이터는 출력물에서 누락될 수 있습니다.
- **투명도**: 복잡한 투명도가 포함된 PDF는 Ghostscript에서 블랙 오버프린트 처리가 상용 RIP만큼 완벽하지 않을 수 있습니다.
- **트래핑(Trapping)**: Ghostscript Captrap으로 래스터 자동 트래핑을 적용하지만, 벡터 트래핑·슬라이딩 트랩·색상쌍별 규칙은 없습니다. 래스터 트래핑 임계값이 소스 코드에 고정되어 있어 신문용지 특성에 맞춘 튜닝이 불가능합니다. Captrap 결과가 부족할 경우 PDF 생성 단계(Acrobat Pro Trap Presets 등)에서 벡터 트래핑을 미리 적용해야 합니다.
- **FTP 전송**: 현재는 LOCAL 저장만 구현되어 있습니다. FTP 타겟은 로그를 남기고 처리를 건너뜁니다.

---

## 15. 분판 TIFF 검증 (vips 합본)

생성된 4개의 1-bit TIFF 판을 다시 합쳐서 CMYK TIFF로 만들어 시각적으로 검증할 수 있습니다.
[vips](https://github.com/libvips/libvips) (libvips CLI)를 사용합니다.

### 명령 시퀀스

```bash
# 1. 4개 분판 TIFF를 채널로 결합 (bandjoin)
vips bandjoin \
  "Newspaper_Plate_Cyan.tif \
   Newspaper_Plate_Magenta.tif \
   Newspaper_Plate_Yellow.tif \
   Newspaper_Plate_Black.tif" \
  Newspaper_Plate.tif

# 2. 해석 모드를 CMYK로 설정
vips copy Newspaper_Plate.tif NN.tif --interpretation cmyk

# 3. 색상 반전 (인쇄용 1-bit는 검=잉크이므로 화면에서 보려면 반전 필요)
vips invert NN.tif NNN.tif

# 4. (선택) 50% 축소하여 미리보기 용량 감소
vips resize NNN.tif NNNN.tif 0.5
```

### 단계별 설명

| 단계 | 명령                              | 설명                                                          |
| ---- | --------------------------------- | ------------------------------------------------------------- |
| 1    | `vips bandjoin`                     | C/M/Y/K 4개 1-bit TIFF를 4채널 단일 TIFF로 결합                 |
| 2    | `vips copy --interpretation cmyk`    | 픽셀 데이터는 그대로 두고 해석 모드만 CMYK로 지정              |
| 3    | `vips invert`                       | 1-bit 망점 데이터는 0=잉크(검), 1=여백(백)이므로 반전하면 화면에서 정상 색상으로 보임 |
| 4    | `vips resize 0.5`                    | 1200 DPI 원본은 매우 크므로 미리보기용으로 축소 (선택 사항)   |

### 검증 포인트

- **색상 정확도**: 합본 TIFF를 CMYK 지원 뷰어(Photoshop, GIMP with CMYK plugin)에서 열어 원본 PDF와 비교
- **망점 패턴**: 확대 시 C/M/Y/K 각각의 스크린 각도가 서로 다르게 교차하는지 확인. rational-tangent 모드(기본): C=74.74°, M=45°, Y=0°, K=15.26°. fixed 모드: C=75°, M=45°, Y=0°, K=15°
- **텍스트 선명도**: 텍스트 영역이 반전 후 검은색으로 깔끔하게 나타나는지 확인
- **오버프린트**: 검은색 텍스트가 다른 색상 위에서 완전히 검은색으로 유지되는지 확인

---

## 16. 상용 RIP 솔루션과의 비교 분석

본 시스템은 Ghostscript 기반의 자체 TIFF 분판 파이프라인을 구축했다. 신문 인쇄 산업에서는 Global Graphics의 Harlequin(Express RIP), EskoFlexo, Heidelberg Prinergy, AGFA Apogee 등 상용 RIP 솔루션이 널리 사용되고 있다. 이 장에서는 현재 구현체와 상용 RIP 간의 기술적 차이, 장단점, 한계를 분석한다.

### 16.1 망점 기술 (Screening)

> 모아레의 개념과 현재 구현 상세는 §6.7 CMYK 스크리닝 각도 섹션을 참조.

| 항목             | 상용 RIP (Harlequin HPS 등)                                       | 본 구현체 (Ghostscript PostScript Halftone)                     |
| ---------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| 스크리닝 방식    | FM/하이브리드 스크리닝 지원 (모아레 원천 차단)                       | AM 스크리닝만 (로제트 패턴 잔존, 각도 정밀화로 가시성 감소)         |
| 망점 형상 제어   | 독자 알고리즘(HPS, HDS 등)으로 중간 톤에서 도트 게인 최소화           | Euclidean dot (`abs exch abs 2 copy add ...`) PostScript SpotFunction |
| 모아레 억제      | 해상도에 맞춰 수학적으로 완벽한 망점 생성 → 로제트 패턴 깨짐 원천 차단 | rational-tangent 모드로 반올림 오차 제거(0.26°) + Yellow 주파수 오프셋. AM 스크리닝 근본 한계로 로제트 잔존 |
| 가변 망점        | 영역별로 다른 LPI/각도 적용 가능 (Frequency Modulated Screening)    | 판별 최적화 주파수(105.2~108 LPI) 지원. 영역별 가변은 불가. 각도는 rational-tangent 또는 fixed 선택 가능 |
| 도트 게인 보정   | RIP 자체 보정 곡선(Dot Gain Curve) 내장                             | 별도 보정 없음 (ICC 프로파일의 Tone Reproduction Curve에 의존)     |

**분석**: Euclidean dot은 중간 톤(50%)에서 원형에 가까운 도트를 형성하므로, 신문용지(갱지)의 높은 도트 게인 환경에서 둥근 도트가 잉크를 넓게 퍼지게 하여 50% 중간 톤에서 망점이 뭉치는(ink filling) 현상을 상대적으로 잘 억제한다. 이는 신문 인쇄에 적합한 선택이다. rational-tangent 모드는 유리 탄젠트 정확 각도로 Ghostscript 반올림 오차를 0.26°까지 줄이고 Yellow 주파수 +8% 오프셋으로 모아레 가시성을 감소시키지만, AM 스크리닝의 근본 한계로 로제트 패턴 자체는 잔존한다. 상용 RIP의 HPS(Harlequin Precision Screening)는 더 정교한 도트 형상 제어와 함께 미세한 스크린 각도 오차를 보정하여 모아레를 원천 차단한다.

**상용 RIP 대비 핵심 약점**: 본 시스템은 AM 스크리닝만 지원하므로, 망점 간섭으로 인한 로제트 패턴이 잔존합니다. 상용 RIP은 FM(Frequency Modulated) 스크리닝으로 망점 위치를 무작위화하여 모아레를 원천 차단하지만, FM은 신문용지(갱지)의 높은 잉크 흡수율에서 작은 망점이 뭉쳐 톤 손실이 발생하므로 신문 인쇄에는 AM이 더 적합합니다. 도트 형상이 Euclidean dot으로 고정되어 있어, 타원형 도트(ISO 12647-3 권장, 50% 톤 점프 완화)를 사용하는 상용 RIP 대비 중간 톤 품질이 다소 떨어집니다. 영역별 가변 스크리닝(사진 영역과 텍스트 영역을 다르게)도 불가능합니다.

### 16.2 투명도 처리 (Transparency Flattening)

| 항목               | 상용 RIP                                                | 본 구현체 (Ghostscript)                                       |
| ------------------ | ------------------------------------------------------- | ------------------------------------------------------------- |
| PDF 투명도 병합    | 자체 Flattening Engine으로 복잡한 투명도 객체를 정확히 처리 | `-dOverprint=/enable` + `-dOPM=1`으로 오버프린트 처리, 복잡한 투명도는 래스터화 폴백 |
| 그라데이션/블렌드  | 벡터 상태에서 정확한 색상 보간                            | Ghostscript가 벡터를 래스터로 변환 후 처리 → 계단 현상 가능   |
| K100 텍스트 위 투명도 | 투명도와 오버프린트가 겹쳐도 정확히 렌더링                | Ghostscript 버전에 따라 K100 텍스트가 파지거나 회색으로 변할 리스크 존재 |

**분석**: 이 시스템의 PDF는 pdf-lib로 직접 생성하므로, HTML/CSS 기반의 투명도(opacity, rgba)가 포함되지 않는다. 텍스트는 pdf-lib의 `drawText`로 벡터 텍스트로 그려지고, 이미지는 snippet PDF로 합성되므로, 상용 RIP에서 문제가 되는 "투명도 + 오버프린트 겹침" 시나리오가 발생할 확률이 낮다. 다만 광고주가 외부에서 제공한 PDF가 EPS로 포함될 경우, 해당 EPS 내부의 투명도 처리는 Ghostscript에 의존하게 된다.

### 16.3 오버프린트 (Overprint) 및 블랙 보존

| 항목               | 상용 RIP                                             | 본 구현체                                              |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------------ |
| Black Overprint    | RIP 자체에서 정확하게 처리                            | `-dOverprint=/enable -dOPM=1`으로 활성화               |
| KPreserve 모드     | 다양한 Black Preservation 알고리즘 제공               | `-dKPreserve=2` (Black Source Overprint)               |
| BlackText          | 텍스트의 검은색을 100% K로 강제                       | `-dBlackText=true`로 활성화                             |
| 안정성             | 모든 PDF 버전/구성에서 일관된 결과                     | Ghostscript 버전에 따라 tiffsep 장치의 오버프린트 동작이 미세하게 다를 수 있음 |

**분석**: `-dOverprint=/enable`과 `-dOPM=1`은 Ghostscript에서 Black Overprint를 활성화하는 표준 설정이며, 신문 인쇄의 K100 텍스트가 CMYK 4도 분판에서 C/M/Y 판에 누출되지 않도록 보장한다. `-dKPreserve=2`는 Black Source Overprint 모드로, 검은색 영역의 C/M/Y 성분을 제거하고 K만 유지한다. 이는 상용 RIP의 기본 동작과 일치한다. 다만 Ghostscript는 버전에 따라 tiffsep 장치의 오버프린트 해석이 미세하게 달라질 수 있으므로, Ghostscript 버전 업그레이드 시 회귀 테스트가 필요하다.

### 16.4 트래핑 (Trapping)

> 트래핑의 개념과 현재 구현 상세는 §4.3 `-dTrapX=4` / `-dTrapY=4` 섹션을 참조.

| 항목        | 상용 RIP                                           | 본 구현체 (Ghostscript Captrap)                          |
| ----------- | -------------------------------------------------- | -------------------------------------------------------- |
| 자동 트래핑 | 자체 트래핑 엔진으로 인접 색상 간 겹침 자동 생성     | Captrap 비트맵 트래핑 (`-dTrapX=4 -dTrapY=4`, TrapOrder)   |
| 트랩 방식   | 벡터 + 래스터 하이브리드                              | 래스터(비트맵)만                                          |
| 트랩 폭     | 인쇄기별 0.05~0.1mm 튜닝 가능                          | 0.17mm 고정 (1200 DPI 기준 TrapX/Y=4px)                    |
| 임계값      | 설정 가능 (색상쌍별, 인쇄기별)                         | 소스 코드 고정 (0.8× 비율, -16)                             |
| 슬라이딩 트랩 | 지원                                                | 미지원                                                    |
| 트랩 색 감소 | 0~100% 설정 가능                                      | 미지원                                                    |
| 벡터 트랩 정밀도 | 객체 경계를 벡터 수준에서 정확히 계산              | 픽셀 단위 판단 (픽셀 경계 정렬)                              |
| 핀 어긋남   | 트래핑으로 흰 틈(White Gap) 방지                      | Captrap으로 C/M/Y 경계 흰 틈 보완 (K 판은 BlackText/Overprint로 보호) |
| 빌드 조건   | —                                                  | `ENABLE_TRAPPING` 활성화 빌드 필요 (특허 리스크 검토 필수)    |

**분석**: 신문 윤전기는 고속 인쇄(15,000~70,000부/시간)이므로 핀(Registration) 정밀도가 상대적으로 낮다. 상용 RIP은 자체 트래핑 엔진으로 인접 색상 간 0.05~0.1mm 정도의 겹침(Trap)을 자동 생성하여 흰 틈을 방지한다. 본 시스템은 Ghostscript 내장 Captrap 엔진을 활성화하여 래스터 수준의 자동 트래핑을 적용한다. 신문 100 LPI 표준 트랩 폭 0.15mm를 목표로 1200 DPI에서 `TrapX=4 TrapY=4`(≈0.17mm)를 적용하며, TrapOrder `[3 1 0 2]`(K→M→C→Y)로 어두운 잉크 우선 처리한다.

**상용 RIP 대비 핵심 약점**: Captrap은 래스터 트래핑만 지원하므로, 벡터 객체 경계를 정확히 계산하는 상용 RIP의 하이브리드/벡터 트래핑 대비 정밀도가 떨어진다. 트랩 폭(0.17mm)과 임계값이 고정되어 있어 인쇄기/용지 특성에 맞춘 튜닝이 불가능하다. 슬라이딩 트랩, 색상쌍별 규칙, 트랩 색 감소 기능도 없다. 하지만 K100 텍스트/객체는 `-dBlackText=true`/`-dKPreserve=2`/`-dOverprint=/enable`/`-dOPM=1`으로 이미 보호되어 있으므로, Captrap은 C/M/Y 경계 보완에만 집중하면 된다. 신문 용지의 26% 도트 게인이 작은 갭을 자체 보완하므로 과도한 트랩은 불필요하며, 0.17mm 트랩 폭은 ISO 12647-3:2013 신문 레지스터 허용오차 200µm 내에서 효과적이다.

Captrap 활성화를 위해서는 Ghostscript가 `ENABLE_TRAPPING` 매크로로 빌드되어야 하며, 이는 1990년대 트래핑 특허 회피 목적의 기본 비활성화 정책과 충돌한다. 빌드 확인 방법은 4.5절 참조. Captrap 결과가 부족할 경우 Acrobat Pro Trap Presets(벡터 트래핑) 도입을 검토한다.

### 16.5 컬러 캘리브레이션 (Color Calibration)

| 항목             | 상용 RIP                                                  | 본 구현체                                                |
| ---------------- | --------------------------------------------------------- | -------------------------------------------------------- |
| ICC 프로파일     | 다양한 ICC 프로파일 지원, 실시간 프로파일 교체 가능           | `WAN-IFRAnewspaper26v5.icc` 고정 사용                     |
| 도트 게인 보정   | RIP 자체 보정 곡선으로 인쇄기 특성에 맞춘 보정               | ICC 프로파일의 TRC(Tone Reproduction Curve)에 의존         |
| 잉크 제한        | Total Ink Coverage(TIC) 제한 기능 내장                       | 별도 제한 없음                                            |
| 그라데이션 매칭   | G7/SWOP/WAN-IFRA 등 다양한 표준에 맞춘 자동 보정               | WAN-IFRA newspaper 26v5 프로파일로 단일 표준 적용           |

**분석**: WAN-IFRA newspaper 26v5 ICC 프로파일은 신문 인쇄의 국제 표준이며, WAN-IFRA(World Association of Newspapers and News Publishers)에서 정의한 신문용지(갱지) 특성을 반영한다. 이 프로파일을 `-sDefaultCMYKProfile`과 `-sOutputICCProfile`로 동시에 사용하므로, 소스 CMYK를 WAN-IFRA 표준으로 변환하면서 분판한다. 상용 RIP은 인쇄기마다 별도의 캘리브레이션 곡선을 적용할 수 있지만, 본 시스템은 단일 프로파일로 고정되어 있으므로, 인쇄기 교체/튜닝 시 프로파일 교체가 필요하다.

### 16.6 성능 및 비용

| 항목        | 상용 RIP                                                    | 본 구현체 (Ghostscript)                              |
| ----------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| 라이선스    | 연간 수백만 원~수천만 원 (사이트 라이선스, 유지보수 포함)     | 무료 (AGPL v3) 또는 상용 라이선스 (Artifex)            |
| 처리 속도   | 전용 하드웨어/최적화 엔진으로 고속 처리                       | 범용 서버에서 Ghostscript 실행, 상대적으로 느림         |
| 확장성      | 라이선스 서버 기반 동시 처리 제한                              | 무제한 병렬 처리 가능 (서버 리소스 허용 범위)            |
| 자동화      | 워크플로우 엔진 내장 (Hot Folder, JDF 연동)                    | Node.js CLI로 자체 구축 (PrintControl 상태 기반 루프)   |
| 유지보수    | 벤더 기술 지원, 정기 업데이트                                 | 오픈소스 커뮤니티 + 자체 개발팀 유지보수                |

**분석**: 본 시스템의 가장 큰 장점은 비용과 자동화 유연성이다. 상용 RIP은 연간 라이선스 비용이 발생하고 워크플로우 커스터마이징이 제한적이지만, Ghostscript 기반 시스템은 무료이며 PrintControl 상태 머신으로 자체 워크플로우를 구축할 수 있다. 4개 판(C/M/Y/K)을 `Promise.all`로 병렬 처리하므로 처리 속도도 단일 코어 대비 4배 향상된다.

### 16.7 종합 평가

#### 본 시스템의 장점 (상용 RIP 대비)

1. **비용 효율성**: 라이선스 비용 없이 무료로 운영 가능
2. **자동화 유연성**: PrintControl DB 기반 상태 머신으로 자체 워크플로우 구축, 외부 시스템(API, 웹훅)과 자유롭게 연동
3. **병렬 처리**: Node.js의 비동기 I/O + `Promise.all`로 4판 동시 망점 처리
4. **투명한 설정**: 모든 Ghostscript 옵션이 소스 코드에 명시되어 있어, 인쇄 결과에 영향을 미치는 모든 설정을 추적 가능
5. **WAN-IFRA 표준 준수**: 신문 인쇄 국제 표준 ICC 프로파일 적용
6. **텍스트 품질**: `-dTextAlphaBits=1`로 텍스트 안티에일리어싱을 끄고, `-dBlackText=true`로 순흑 텍스트를 보장하여 망점 처리 후에도 텍스트가 선명하게 유지
7. **Euclidean dot**: 신문용지의 도트 게인 특성을 고려한 망점 형상 선택
8. **자동 트래핑**: Ghostscript Captrap으로 래스터 자동 트래핑 적용 (TrapX/Y=4px, ≈0.17mm). K 판은 BlackText/Overprint로 보호, C/M/Y 경계는 Captrap으로 보완
9. **모아레 억제**: rational-tangent 모드로 유리 탄젠트 정확 각도(반올림 오차 0.26° vs fixed 모드 3.4°)와 Yellow 주파수 +8% 오프셋으로 모아레 가시성 감소. ISO 12647-3 신문 스크리닝 권장 방식

#### 본 시스템의 한계 (상용 RIP 대비)

1. **트래핑 — 래스터만 지원 (개념은 §4.3 참조)**: Captrap은 비트맵 트래핑만 지원한다. 상용 RIP의 벡터 트래핑은 객체 경계를 벡터 수준에서 정확히 계산하여 트랩을 생성하지만, Captrap은 렌더링된 픽셀 단위로만 판단하므로 정밀도가 떨어진다. 트랩 폭(0.17mm)과 임계값이 소스 코드에 고정되어 인쇄기/용지 특성에 맞춘 튜닝이 불가능하다. 슬라이딩 트랩, 색상쌍별 규칙, 트랩 색 감소 기능도 없다. 신문 용지의 26% 도트 게인이 작은 갭을 자체 보완하므로 실제로는 효과적이지만, 정밀한 컬러 인쇄에서는 한계가 드러날 수 있다. Captrap 결과 부족 시 Acrobat Pro Trap Presets 등 벡터 트래핑 도입 검토 필요.

2. **모아레 — AM 스크리닝 근본 한계 (개념은 §6.7 참조)**: rational-tangent 모드로 유리 탄젠트 각도 반올림 오차를 0.26°까지 줄이고 Yellow 주파수 +8% 오프셋으로 모아레를 억제하지만, AM 스크리닝의 근본 한계로 **로제트 패턴 자체는 잔존**한다. 상용 RIP은 FM(Frequency Modulated) 스크리닝으로 망점 위치를 무작위화하여 모아레를 원천 차단하지만, FM은 신문용지(갱지)의 높은 잉크 흡수율에서 작은 망점이 뭉쳐 톤 손실이 발생하므로 신문에는 AM이 더 적합하다. 다만 도트 형상이 Euclidean dot으로 고정되어, 타원형 도트(ISO 12647-3 권장)를 사용하는 상용 RIP 대비 중간 톤(50%)에서 톤 점프(Tone Jump)가 발생할 수 있다. 영역별 가변 스크리닝(사진/텍스트 영역 다르게)도 불가능하다.

3. **복잡한 투명도 처리**: 외부 광고 EPS 내 투명도 객체가 있는 경우, Ghostscript 래스터화 폴백으로 품질 저하 가능
4. **단일 ICC 프로파일**: 인쇄기별 캘리브레이션이 불가능하며, 프로파일 교체 시 수동 작업 필요
5. **도트 게인 보정 곡선**: RIP 자체 보정이 없어, 인쇄기 특성에 따른 미세 조정이 제한적
6. **버전 의존성**: Ghostscript 버전 업그레이드 시 tiffsep 장치의 오버프린트 동작이 미세하게 변경될 수 있어 회귀 테스트 필요

#### 권장 사항

| 시나리오                        | 권장                                      |
| ------------------------------- | ----------------------------------------- |
| 자체 제작 지면(텍스트 중심)     | 본 시스템 적합 (비용 효율적, 텍스트 품질 양호) |
| 외부 광고주 PDF 포함 지면        | 사전 검증(preflight) 후 처리, 복잡한 투명도가 있는 경우 상용 RIP 검토 |
| 컬러 품질이 중요한 지면          | Captrap 트래핑 결과 검증 후, 부족 시 상용 RIP의 도트 게인 보정 곡선 및 벡터 트래핑 검토 |
| 모아레가 가시적인 지면           | rational-tangent 모드(기본) 적용 후 검증. 잔존 시 타원형 도트 도입 또는 상용 RIP의 FM/하이브리드 스크리닝 검토 |
| 대량 자동화 처리                 | 본 시스템 적합 (병렬 처리, 무료, 유연한 워크플로우) |
| 인쇄기 교체/튜닝 후             | ICC 프로파일 교체 필요, 캘리브레이션 테스트 권장 |

---

## 17. 참고 자료

- `apps/pdf-gen/src/tiff/tiff.ts`: 본 문서의 핵심 구현 파일
- `apps/pdf-gen/src/lib/output-target.ts`: 출력 타겟 파싱, 파일명 생성, 상태 업데이트
- `apps/pdf-gen/src/lib/print-control.ts`: PrintControl 조회
- `apps/pdf-gen/icc/WAN-IFRAnewspaper26v5.icc`: 신문 인쇄용 ICC 프로파일
- `apps/pdf-gen/ARCHITECTURE.md`: pdf-gen 패키지 전체 구조
- `paper-gen/RULES.md`: 루트 코딩 표준
- `packages/imaging/src/tiff/tiff-to-gray-raw.ts`: `tiffToGrayRaw()` — Step 2 RAW 추출
- `packages/imaging/src/tiff/get-tiff-dimensions.ts`: `getTiffDimensions()` — Step 3 이미지 크기 측정
- `packages/imaging/src/image/image-meta.ts`: `getImageMeta()` — `getTiffDimensions`의 기반 함수
- `packages/imaging/src/image/image-meta-extended.ts`: `getImageMetaExtended()` — colorspace 분류 포함 메타데이터
- `packages/imaging/src/image/thumbnail.ts`: `generateThumbnail()` — 썸네일 생성
- `packages/imaging/src/eps/potrace-runner.ts`: Potrace 백엔드 추상화 (WASM/CLI, `POTRACE_BACKEND` 환경 변수)
