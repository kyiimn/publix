결론부터 말씀드리면, muhammara는 EPS 파일을 직접 읽거나 해석하는 기능이 없습니다. EPS(Encapsulated PostScript)는 매우 오래된 포맷이며, 이를 해석하려면 PostScript 인터프리터가 필요합니다.

하지만 신문 제작 환경에서 이미 Ghostscript를 사용하고 계시므로, 다음과 같은 **2단계 우회 전략(Best Practice)**으로 완벽하게 구현할 수 있습니다.

변환 (Ghostscript): EPS를 벡터 속성이 살아있는 PDF로 변환합니다.
합성 & 크롭 (Muhammara): 변환된 PDF를 불러와서, Clipping Path(클리핑 마스크) 기능을 이용해 원하는 부분만 보이게 잘라내어 배치합니다.
이 방식은 벡터 데이터(글자, 선)가 깨지지 않고 유지되므로 인쇄 품질에 가장 좋습니다.

🏛️ 구현 아키텍처
서버: Node.js (Express)
EPS 처리: Ghostscript (EPS → 임시 PDF 변환)
PDF 합성: Muhammara (임시 PDF를 로드하여 Clipping 후 배치)
1. EPS를 PDF로 변환 (Ghostscript)
먼저 EPS를 PDF로 변환하는 헬퍼 함수입니다. Ghostscript의 -dEPSCrop 옵션을 사용하면 EPS의 BoundingBox에 딱 맞게 PDF를 만들어줍니다.

// src/services/EpsConverter.ts
import { spawn } from 'child_process';

export const convertEpsToPdf = (epsPath: string, outputPdfPath: string): Promise<string> => {
  // Ghostscript 명령어
  // -dEPSCrop: EPS의 BoundingBox 크기대로 자름
  // -dPDFSETTINGS=/prepress: 인쇄용 고화질 설정
  const args = [
    '-o', outputPdfPath,
    '-sDEVICE=pdfwrite',
    '-dEPSCrop',
    '-dPDFSETTINGS=/prepress',
    epsPath
  ];

  return new Promise((resolve, reject) => {
    const gs = spawn('gs', args);
    gs.on('close', (code) => {
      if (code === 0) resolve(outputPdfPath);
      else reject(new Error(`EPS Conversion failed with code ${code}`));
    });
  });
};
2. PDF에 '잘라내어(Crop)' 붙여넣기 (Muhammara)
muhammara에는 이미지를 자르는 crop 함수가 따로 없지만, **"보여줄 영역(Clip)"**을 설정하고 그리는 방식(Masking)을 사용합니다.

// src/services/PdfComposer.ts
import muhammara from 'muhammara';

export class PdfComposer {
  
  /**
   * 변환된 PDF(Source)의 특정 영역을 잘라내어 타겟 PDF에 붙여넣습니다.
   */
  embedCroppedPdf(
    targetPdfPath: string,
    sourcePdfPath: string, // EPS에서 변환된 PDF
    destX: number,         // 붙여넣을 위치 X
    destY: number,         // 붙여넣을 위치 Y
    cropRect: { x: number, y: number, w: number, h: number }, // 소스에서 잘라낼 영역 (좌하단 기준 아님, 소스 PDF 내부 좌표)
    scale: number = 1.0
  ) {
    const pdfWriter = muhammara.createWriterToModify(targetPdfPath);
    const pageModifier = pdfWriter.createPageModifier(0); // 0번 페이지 수정
    const context = pageModifier.startContext().getContext();

    // 1. 소스 PDF를 FormXObject로 로드 (벡터 속성 유지됨)
    // 소스 PDF의 0번 페이지를 가져옴
    const sourceForm = pdfWriter.createFormXObjectFromPDF(sourcePdfPath, muhammara.ePDFPageBoxMediaBox);

    if (!sourceForm) {
      console.error("Failed to load source PDF");
      pdfWriter.end();
      return;
    }

    // 2. 그래픽 상태 저장 (q)
    context.q();

    // 3. Clipping Mask 설정 (잘라낼 영역 만들기)
    // 이 사각형 안의 내용만 보임. 좌표는 타겟 페이지 기준입니다.
    // 사용자가 원하는 destX, destY 위치에 cropRect.w, cropRect.h 크기의 창문을 뚫는 개념입니다.
    context.cm(1, 0, 0, 1, destX, destY); // 원점을 목적지 위치로 이동
    context.re(0, 0, cropRect.w * scale, cropRect.h * scale); // 0,0 에서 크기만큼 사각형 그림
    context.W(); // Clipping Path 설정 (이 사각형 밖은 안 그려짐)
    context.n(); // Path 닫기 (선은 그리지 않음)

    // 4. 소스 PDF 그리기
    // Clipping 영역에 맞춰서 소스 이미지를 이동시켜야 함
    // 만약 소스 이미지의 (100, 100) 좌표부터 보여주고 싶다면, 이미지를 (-100, -100) 만큼 이동시켜서 그려야 함.
    const formId = sourceForm.id;
    
    // 이미지를 이동(Translate) 및 스케일링하여 그리기
    // cropRect.x, cropRect.y는 소스 PDF 내에서 잘라내기 시작할 좌표
    context.cm(scale, 0, 0, scale, -cropRect.x * scale, -cropRect.y * scale);
    
    // XObject 그리기
    pdfWriter.getObjectsContext().writeFreeContext(`/${pdfWriter.getImageFormName(formId)} Do\n`);

    // 5. 그래픽 상태 복원 (Q)
    context.Q();

    pageModifier.endContext().writePage();
    pdfWriter.end();
  }
}
3. 전체 실행 로직
// src/app.ts (예제)
import path from 'path';
import { convertEpsToPdf } from './services/EpsConverter';
import { PdfComposer } from './services/PdfComposer';

const run = async () => {
  const epsPath = path.join(__dirname, '../assets/weather_map.eps');
  const tempPdfPath = path.join(__dirname, '../temp/converted_eps.pdf');
  const targetPdfPath = path.join(__dirname, '../temp/newspaper_page.pdf');

  try {
    // 1단계: EPS -> PDF 변환 (벡터 유지)
    console.log('Converting EPS to PDF...');
    await convertEpsToPdf(epsPath, tempPdfPath);

    // 2단계: 특정 부분 잘라내어 합성
    const composer = new PdfComposer();
    
    console.log('Embedding cropped PDF...');
    composer.embedCroppedPdf(
      targetPdfPath,
      tempPdfPath,
      50, 50,  // 신문 페이지 내 배치 위치 (좌하단 기준 x, y)
      { 
        x: 100, y: 100, // EPS 원본 내에서 잘라낼 시작 위치 (EPS 좌표계)
        w: 200, h: 150  // 잘라낼 너비, 높이
      },
      1.0 // 스케일 (1.0 = 원본 크기)
    );

    console.log('Done!');
  } catch (err) {
    console.error(err);
  }
};

run();
💡 핵심 포인트 및 주의사항
좌표계 혼동 주의:

muhammara의 PDF 좌표계는 **좌하단이 (0,0)**입니다.
EPS를 변환한 PDF 역시 좌하단이 (0,0)입니다.
따라서 cropRect.y를 설정할 때, "위에서부터 얼마"가 아니라 "바닥에서부터 얼마"인 위치를 지정해야 합니다. 만약 "위에서 100px"을 자르고 싶다면, EPS높이 - 100px 위치를 계산해야 합니다.
왜 EPS 직접 파싱이 아닌 변환인가?

EPS를 픽셀(이미지)로 변환해버리면 글자가 흐릿해집니다.
위 방식처럼 EPS -> PDF 변환을 거치면, Ghostscript가 EPS의 벡터 정보를 PDF의 벡터 명령어로 변환해줍니다.
muhammara는 이 벡터 PDF를 그대로 가져와(FormXObject) 페이지에 얹기만 하므로, 최종 인쇄 시 확대해도 깨지지 않는 최상의 품질을 얻을 수 있습니다.
리소스 이름 처리:

위 코드의 writeFreeContext 부분에서 getImageFormName을 사용하는 것은 muhammara 내부적으로 등록된 리소스 이름을 가져오기 위함입니다. context.drawXObject라는 래퍼 함수가 있다면 그것을 써도 되지만, 저수준 제어(cm, W 등)와 섞어 쓸 때는 위 방식이 안전합니다.
이 방식을 사용하면 날씨 지도, 주식 시황판 등 EPS로 들어오는 벡터 데이터를 깨짐 없이 신문 레이아웃의 정확한 위치에 트리밍하여 넣을 수 있습니다.