export const processPreflight = () => {
  /* 블랙 오버프린트 강제 설정 (가장 중요)
    신문 인쇄 사고의 대부분은 검정 글자가 'Knockout(배경을 파내기)'으로 설정되어 생기는 핀 어긋남입니다.
    cpdf를 사용하면 PDF 내의 모든 K100 개체에 오버프린트 속성을 강제로 부여할 수 있습니다.
    # cpdf -set-overprint-black-all input.pdf -o output_preflighted.pdf
  */

  /* 색공간 강제 변환 (CMYK 교정)
    신문사로 들어오는 PDF 중에는 RGB 이미지가 포함된 경우가 많습니다.
    Ghostscript에서도 변환이 가능하지만, cpdf에서 미리 CMYK로 단일화하면 오류를 줄일 수 있습니다.
    # cpdf -color-rgb-to-cmyk input.pdf -o output_cmyk.pdf
  */

  /* 하위 버전 호환성 및 투명도 병합 준비
    신문용 RIP(ExpressRIP 포함)이나 Ghostscript의 구형 버전은 최신 PDF 1.6~1.7의 투명도 효과에서
    가끔 충돌을 일으킵니다. cpdf로 버전을 낮추어 구조를 단순화할 수 있습니다.
    # cpdf -set-pdf-version 1.4 input.pdf -o output_v14.pdf
  */
}