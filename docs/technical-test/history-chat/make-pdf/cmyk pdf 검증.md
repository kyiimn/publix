특정 Pdf가 내부 요소(이미지 등), 색상등 모두 cmyk 색상공간인지 판별할수 있는 수단이 있는가? 리눅스에서

네, 리눅스 환경에서 PDF 내부의 **이미지(비트맵)**와 **텍스트/도형(벡터)**이 모두 CMYK인지 판별하는 것은 가능하지만, 단일 명령어로 "Yes/No"가 나오는 완벽한 툴은 드뭅니다. 보통 2가지 단계를 조합하여 확인하는 것이 가장 정확합니다.

주로 사용하는 툴은 **Poppler(pdfimages)**와 Ghostscript, 그리고 QPDF입니다.

1. 이미지(비트맵) 확인: pdfimages (가장 빠름)
PDF 안에 포함된 사진이나 그림 파일들의 색상 공간을 확인하는 가장 확실한 방법입니다. poppler-utils 패키지에 포함되어 있습니다.

설치 (Ubuntu/Debian):

Bash
sudo apt-get install poppler-utils
사용법:

Bash
pdfimages -list 파일명.pdf
결과 해석: 출력되는 표에서 color 열을 확인합니다.

cmyk: CMYK 색상 공간 (OK)

gray: 흑백 (인쇄 시 보통 OK)

rgb: RGB 색상 공간 (주의: CMYK가 아님)

icc: ICC 프로파일 기반 (내부 프로파일을 추가로 확인해야 함)

만약 rgb가 하나라도 보이면 그 PDF는 100% CMYK가 아닙니다.

2. 텍스트 및 도형(벡터) 확인: grep + qpdf
pdfimages는 텍스트나 일러스트레이터로 그린 도형은 확인하지 못합니다. 이를 확인하려면 PDF 내부 스트림을 압축 해제한 뒤 DeviceRGB라는 키워드가 있는지 검색해야 합니다.

설치:

Bash
sudo apt-get install qpdf
사용법:

Bash
# PDF의 압축을 풀어서(uncompress) 표준 출력으로 보내고, grep으로 RGB 선언을 찾음
qpdf --stream-data=uncompress 파일명.pdf - | grep "/DeviceRGB"
결과 해석:

결과가 출력됨: PDF 내부 어딘가에 RGB 색상 공간이 정의되어 있습니다. (CMYK 전용이 아님)

결과 없음: 명시적인 RGB 선언이 없습니다. (CMYK 또는 Grayscale일 확률 높음)

3. 전체 잉크 커버리지 확인: Ghostscript (최종 인쇄 시뮬레이션)
이 방법은 "이 PDF를 인쇄하면 실제로 어떤 잉크가 찍히는가?"를 시뮬레이션합니다. 만약 RGB 요소가 있더라도 결과적으로 C, M, Y, K 4가지 잉크로 분판이 가능한지 확인할 때 유용합니다.

설치:

Bash
sudo apt-get install ghostscript
사용법:

Bash
gs -o - -sDEVICE=inkcov 파일명.pdf
결과 해석:

Plaintext
Page 1
 0.00000  0.00000  0.00000  1.00000 CMYK OK
Page 2
 0.12345  0.45678  0.00000  0.10000 CMYK OK
각 페이지별로 Cyan, Magenta, Yellow, Black의 잉크 사용량(0.0 ~ 1.0)을 보여줍니다.

이 명령어 자체는 RGB 여부를 알려주진 않지만, CMYK 분판 결과를 미리 확인하는 용도로 인쇄소에서 많이 사용합니다.

4. (추천) 자동화 스크립트 예시
위의 과정들을 합쳐서 "RGB가 포함되어 있는지" 판별하는 쉘 스크립트 로직은 다음과 같습니다.

Bash
#!/bin/bash

FILE="input.pdf"

# 1. 이미지 검사 (RGB가 있는지 확인)
IMG_CHECK=$(pdfimages -list "$FILE" | awk '{print $4}' | grep -i "rgb")

# 2. 벡터/텍스트 검사 (DeviceRGB가 있는지 확인)
# qpdf로 압축 해제 후 grep
VEC_CHECK=$(qpdf --stream-data=uncompress "$FILE" - | grep "/DeviceRGB")

if [ -n "$IMG_CHECK" ] || [ -n "$VEC_CHECK" ]; then
    echo "❌ 경고: 이 PDF에는 RGB 요소가 포함되어 있습니다."
    
    if [ -n "$IMG_CHECK" ]; then echo "  - RGB 이미지가 발견되었습니다."; fi
    if [ -n "$VEC_CHECK" ]; then echo "  - RGB 벡터/텍스트가 발견되었습니다."; fi
else
    echo "✅ 통과: RGB 요소가 발견되지 않았습니다 (CMYK/Grayscale)."
fi
요약
검사 대상	추천 도구	명령어 핵심
내부 이미지	pdfimages	pdfimages -list 파일.pdf
텍스트/도형	qpdf + grep	`qpdf ...
최종 분판	Ghostscript	gs -sDEVICE=inkcov ...
다음 단계로 무엇을 도와드릴까요? 이 판별 로직을 활용해서, 만약 RGB가 포함된 PDF가 들어오면 Ghostscript를 사용하여 자동으로 CMYK로 변환하는 명령어를 알려드릴까요?

pdfimages에서 color값에 icc가 표시되는데 내부 ICC프로파일 확인 방법

pdfimages -list 결과에서 icc라고 표시되는 것은 해당 이미지가 단순한 DeviceRGB나 DeviceCMYK가 아니라, **별도의 ICC 프로파일(Color Profile)**을 통해 색상이 정의되어 있다는 뜻입니다.

이 경우, 해당 이미지가 실제로 RGB 기반인지 CMYK 기반인지 확인하려면 이미지를 추출한 뒤 메타데이터를 확인해야 합니다. 리눅스에서 이를 확인하는 가장 확실한 단계별 방법을 알려드립니다.

1단계: 원본 이미지 추출하기 (-all 옵션 사용)
pdfimages를 사용하여 이미지를 파일로 내려받습니다. 이때 반드시 -all 옵션을 써야 원본 포맷(보통 TIFF나 PNG 등)과 ICC 프로파일이 손상 없이 추출됩니다.

Bash
# 사용법: pdfimages -all [PDF파일명] [저장될_이미지_접두사]
pdfimages -all input.pdf extracted_img
실행 후 extracted_img-000.tif, extracted_img-001.png 등의 파일이 생성됩니다.

icc로 표시된 이미지는 보통 .tif 또는 .png로 추출됩니다.

2단계: 색상 공간(Color Space) 및 프로파일 확인
추출된 이미지 파일을 분석하여 실제 베이스가 되는 색상 공간을 확인합니다. 두 가지 도구를 추천합니다.

방법 A: ImageMagick (identify) 사용 (가장 보편적)
ImageMagick이 설치되어 있다면 가장 빠르게 확인할 수 있습니다.

Bash
# 상세 정보 출력 후 'Colorspace'와 'Profile' 검색
identify -verbose extracted_img-000.tif | grep -E "Colorspace|Profile:"
결과 해석:

Colorspace: CMYK → CMYK입니다. (인쇄 안전)

Colorspace: sRGB 또는 RGB → RGB입니다. (CMYK 변환 필요)

Profile: ... → 적용된 ICC 프로파일의 이름이 나옵니다.

방법 B: ExifTool 사용 (더 상세한 정보)
exiftool은 메타데이터를 더 보기 좋게 보여주며, 프로파일의 정확한 명칭(Description)을 확인할 때 유리합니다.

설치 (없을 경우):

Bash
sudo apt-get install libimage-exiftool-perl
사용법:

Bash
exiftool extracted_img-000.tif | grep -E "Color Space|Profile Description"
출력 예시 (CMYK인 경우):

Plaintext
Color Space Data  : CMYK
Profile Description : U.S. Web Coated (SWOP) v2
출력 예시 (RGB인 경우):

Plaintext
Color Space Data  : RGB
Profile Description : sRGB IEC61966-2.1
(참고) 추출하지 않고 확인하는 방법 (mutool)
만약 이미지를 추출하는 과정이 번거롭다면, mupdf-tools 패키지에 포함된 **mutool**을 사용하여 PDF 내부 객체 구조를 직접 조회할 수 있습니다. pdfimages보다 조금 더 깊은 정보를 보여줍니다.

설치:

Bash
sudo apt-get install mupdf-tools
사용법:

Bash
# PDF 내의 모든 이미지 정보를 상세 조회
mutool info -I input.pdf
출력 예시:

Plaintext
Image 1 (1 0 R): [Im0] 450x200 8bpc CMYK (ICC)
위와 같이 CMYK (ICC)라고 명시되어 있다면, ICC 프로파일이 적용된 CMYK 이미지입니다. 반면 RGB (ICC)라면 RGB 이미지입니다.

요약 가이드
가장 추천: mutool info -I input.pdf 명령어로 CMYK (ICC)인지 RGB (ICC)인지 한눈에 확인.

정밀 분석: pdfimages -all로 추출 후 identify나 exiftool로 내부 프로파일 이름까지 확인.

다음 단계로 무엇을 도와드릴까요? 확인 결과 RGB 프로파일(예: sRGB)이 적용된 이미지가 발견되었을 때, Ghostscript를 사용하여 모든 이미지를 강제로 CMYK(예: ISO Coated v2)로 변환하는 명령어를 알려드릴까요?

630x379 8bpc ICC (3945 0 R)

이런게 나옵니다.

630x379 8bpc ICC (3945 0 R)라는 출력은 **"이 이미지의 색상 정보(ICC 프로파일)는 PDF 내부의 3945번 객체에 정의되어 있다"**는 뜻입니다. 즉, 이 줄만으로는 RGB인지 CMYK인지 바로 알 수 없고, 3945번 객체를 열어봐야 알 수 있습니다.

리눅스 터미널에서 **mutool**이나 **qpdf**를 사용해 저 3945번 객체의 내용을 확인하면 바로 판별 가능합니다.

방법 1. mutool show로 객체 내부 확인 (가장 빠름)
방금 mutool info를 실행하셨던 것으로 추정되는데, 이번에는 show 명령어로 3945번 객체를 들여다봅니다.

Bash
# 사용법: mutool show [PDF파일명] [객체번호]
mutool show input.pdf 3945
결과 확인법: 출력된 내용 중에 /N (Number of components)이라는 항목을 찾으세요.

/N 3 → 채널이 3개이므로 RGB (또는 Lab) 입니다.

/N 4 → 채널이 4개이므로 CMYK 입니다.

/Alternate /DeviceRGB → 대체 색공간이 RGB이므로 RGB일 확률이 높습니다.

/Alternate /DeviceCMYK → 대체 색공간이 CMYK이므로 CMYK일 확률이 높습니다.

방법 2. pdfimages의 'comp' 컬럼 확인 (더 쉬움)
만약 mutool이 번거롭다면, 처음에 사용했던 pdfimages -list 명령어를 다시 실행해서 comp (Components) 숫자만 확인하면 됩니다.

Bash
pdfimages -list input.pdf
출력 결과 예시:

Plaintext
page   num  type   width height color comp bpc  enc interp  object ID
---------------------------------------------------------------------
1      0    image  630   379    icc     3   8  image  no     3945  0
여기서 comp 열의 숫자를 보세요.

3: Red, Green, Blue (3채널) → RGB (인쇄 시 변환 필요)

4: Cyan, Magenta, Yellow, Black (4채널) → CMYK (OK)

요약
결국 **"채널(Component) 수"**가 핵심입니다.

3개면 RGB입니다.

4개면 CMYK입니다.

다음 단계로 무엇을 도와드릴까요? 확인 결과 **RGB(3채널)**로 판명될 경우, Ghostscript를 사용하여 텍스트는 선명하게 유지하면서 이미지만 CMYK로 안전하게 변환하는 명령어를 알려드릴까요?
