#!/bin/bash

# ========================================================
#  신문 인쇄용 1-bit TIFF 생성 스크립트 (Production Ready)
# ========================================================

INPUT="input.pdf"
OUTPUT_PREFIX="Newspaper_Plate"

# [설정] 1200 DPI / 100 LPI
DPI=1200
LPI=100
PROFILE="WAN-IFRAnewspaper26v5.icc"

WORK_DIR="$(pwd)/temp_work"
mkdir -p "$WORK_DIR"

# --------------------------------------------------------
# 0. 유효성 검사
# --------------------------------------------------------
if [ ! -f "$INPUT" ]; then echo "❌ 입력 파일 없음"; exit 1; fi
if [ ! -f "$PROFILE" ]; then echo "❌ 프로파일 없음"; exit 1; fi

# --------------------------------------------------------
# 1. 고해상도 분판 (Contone Separation)
# --------------------------------------------------------
echo "=========================================================="
echo " [1단계] 분판 및 래스터화 (TextAlphaBits=1 적용)"
echo "=========================================================="

rm -f "${WORK_DIR}"/*

# [핵심 설정]
# -dTextAlphaBits=1 : 텍스트 안티에일리어싱 끔 (선명한 텍스트)
# -dGraphicsAlphaBits=1 : 그래픽 안티에일리어싱 끔
# -dOPM=1 : 블랙 오버프린트 적용

gs \
 -sDEVICE=tiffsep \
 -dNOPAUSE -dBATCH -dNOSAFER \
 -r$DPI \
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
 -sOutputFile="${WORK_DIR}/temp_plate.tif" \
 -f "$INPUT"

if [ $? -ne 0 ]; then echo "❌ 1단계 에러"; exit 1; fi

# --------------------------------------------------------
# 2. RAW 데이터 추출 (ImageMagick)
# --------------------------------------------------------
echo ">>> RAW 데이터 변환 중..."
FILE_COUNT=0

# tiffsep은 파일명에 괄호를 사용하므로 안전하게 이름 변경 및 변환
for COLOR in Cyan Magenta Yellow Black; do
    SRC="${WORK_DIR}/temp_plate(${COLOR}).tif"
    DST="${WORK_DIR}/temp_plate_${COLOR}.gray"

    if [ -f "$SRC" ]; then
        # ImageMagick을 이용해 헤더 없는 순수 픽셀 데이터(Gray) 추출
        magick "$SRC" -depth 8 gray:"$DST"
        rm "$SRC"
        ((FILE_COUNT++))
    else
        touch "$DST"
    fi
done

if [ $FILE_COUNT -eq 0 ]; then echo "❌ 데이터 없음"; exit 1; fi

# --------------------------------------------------------
# 3. 망점 처리 (Halftoning) - 좌표계 완벽 수정
# --------------------------------------------------------
echo "=========================================================="
echo " [2단계] 망점 생성 (Screening)"
echo "=========================================================="

# 이미지 픽셀 크기 확인
DIMENSIONS=$(magick identify -format "%w %h" "${WORK_DIR}/temp_plate.tif")
WIDTH=$(echo $DIMENSIONS | cut -d' ' -f1)
HEIGHT=$(echo $DIMENSIONS | cut -d' ' -f2)

echo ">>> 이미지 크기: ${WIDTH} x ${HEIGHT}"

# Euclidean Dot Shape
DOT_SHAPE="{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul add 1 sub } { dup mul exch dup mul add 1 exch sub } ifelse }"

process_plate() {
    COLOR_NAME=$1
    ANGLE=$2
    IN_FILE="${WORK_DIR}/temp_plate_${COLOR_NAME}.gray"
    OUT_FILE="${OUTPUT_PREFIX}_${COLOR_NAME}.tif"

    if [ ! -s "$IN_FILE" ]; then return; fi

    echo ">>> 처리 중: ${COLOR_NAME} (${ANGLE}°)"
    
    # [수정된 핵심 로직 설명]
    # 1. scale: 페이지 전체 크기(Points)로 좌표계를 확장하여 이미지를 가득 채움.
    # 2. ImageMatrix: [W 0 0 -H 0 H] 형태로 상하 반전된 데이터를 바로잡음.
    # 3. Decode: [1 0] 으로 설정하여 잉크 농도를 올바르게(Black) 매핑.

    gs \
     -sDEVICE=tiffg4 \
     -sOutputFile="$OUT_FILE" \
     -dNOPAUSE -dBATCH -dNOSAFER \
     -r$DPI \
     -g${WIDTH}x${HEIGHT} \
     -c "
        <</HalftoneType 1 /Frequency $LPI /Angle $ANGLE /SpotFunction $DOT_SHAPE >> sethalftone
        
        /ViewImage {
           /f exch (r) file def
           /imgWidth $WIDTH def 
           /imgHeight $HEIGHT def 
           
           % [수정됨] 픽셀 단위가 아닌 '페이지 물리적 크기'로 스케일링
           currentpagedevice /PageSize get aload pop scale
           
           10 dict begin
             /ImageType 1 def
             /Width imgWidth def 
             /Height imgHeight def
             /BitsPerComponent 8 def
             
             % [수정됨] 0=White(1), 255=Black(0) 매핑
             /Decode [0 1] def 
             
             % [수정됨] Top-Down 이미지 매핑
             /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def
             
             /DataSource f def
             currentdict
           end
           
           image
           f closefile
           showpage
        } def
     " \
     -c "($IN_FILE) ViewImage"
}

process_plate "Cyan"    15 &
process_plate "Magenta" 75 &
process_plate "Yellow"  0  &
process_plate "Black"   45 &

wait

echo ">>> 정리 중..."
rm -rf "$WORK_DIR"
echo "✅ 작업 완료. 결과물을 확인하세요:"
ls -lh ${OUTPUT_PREFIX}*.tif