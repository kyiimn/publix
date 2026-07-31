muhammara (구 HummusJS)를 사용하여 고해상도 CMYK 이미지를 PDF의 정확한 위치에 덮어쓰는(Replacement) 방식은 하이엔드 인쇄 자동화의 핵심 기술입니다.

이 방식의 가장 큰 난관은 **"HTML 상의 이미지 위치(좌표)를 PDF 좌표계로 변환하는 것"**입니다. HTML은 좌상단이 (0,0)이고 96DPI(CSS Pixel) 기준이지만, PDF는 좌하단이 (0,0)이고 72DPI(Point) 기준이기 때문입니다.

아래에 이 좌표 변환 로직이 포함된 완전한 구현 예제를 작성해 드립니다.

📦 1. 패키지 설치
muhammara는 C++ 바인딩이 포함된 라이브러리이므로 빌드 환경이 필요할 수 있습니다.

npm install muhammara @types/muhammara
🧩 2. 데이터 인터페이스 정의
먼저 교체할 이미지의 정보를 담을 인터페이스를 정의합니다.

// src/types.ts

// 이미지 교체 작업에 필요한 메타데이터
export interface ImageReplacementMeta {
  pageIndex: number;    // PDF 페이지 번호 (0부터 시작)
  x: number;            // PDF 기준 x 좌표 (points)
  y: number;            // PDF 기준 y 좌표 (points) - 좌하단 기준
  width: number;        // 너비 (points)
  height: number;       // 높이 (points)
  imgPath: string;      // 로컬 파일 시스템의 고해상도(CMYK) 이미지 경로
}

// Playwright에서 추출한 원시 좌표 데이터
export interface RawElementRect {
  x: number;
  y: number;
  width: number;
  height: number;
  imgSource: string;    // HTML의 img src
  originalPath: string; // 교체할 고해상도 파일 경로 (data-attribute에서 추출)
}
📐 3. 좌표 추출 로직 (Playwright)
HTML 렌더링 시점에 이미지들의 좌표를 계산하여 반환해야 합니다. React 컴포넌트에서 data-original-path 속성을 사용하여 원본 경로를 심어두었다고 가정합니다.

// src/services/PdfGenerator.ts
import { chromium } from 'playwright';
import path from 'path';

export class PdfGenerator {
  // A3 크기 (Points 단위): 841.89 x 1190.55
  private readonly PAGE_WIDTH_PT = 841.89; 
  private readonly PAGE_HEIGHT_PT = 1190.55;
  
  // 변환 비율: 96 DPI(CSS) -> 72 DPI(PDF)
  private readonly PX_TO_PT = 72 / 96;

  async generatePdfWithCoordinates(html: string, outputPath: string) {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    
    // 1. HTML 로드
    await page.setContent(html, { waitUntil: 'networkidle' });

    // 2. 교체 대상 이미지들의 좌표 추출 (브라우저 컨텍스트 내에서 실행)
    // HTML 태그 예시: <img src="low-res.jpg" data-original-path="/data/high-res-cmyk.tif" class="replace-target" />
    const replacementMetas = await page.evaluate((pxToPt) => {
      const images = document.querySelectorAll('img[data-original-path]');
      const results: any[] = [];

      images.forEach((img) => {
        const rect = img.getBoundingClientRect();
        const originalPath = img.getAttribute('data-original-path');

        // CSS Pixel 단위를 PDF Point 단위로 1차 변환
        results.push({
          x: rect.x * pxToPt,
          y: rect.y * pxToPt,
          width: rect.width * pxToPt,
          height: rect.height * pxToPt,
          originalPath: originalPath
        });
      });
      return results;
    }, this.PX_TO_PT);

    // 3. PDF 생성
    await page.pdf({
      path: outputPath,
      format: 'A3', // 실제 신문 크기에 맞게 조정 (예: Tabloid 등)
      printBackground: true
    });

    await browser.close();

    // 4. 좌표 데이터 후처리 (Y축 반전 및 페이지 계산)
    // 주의: 여기서는 1페이지라고 가정. 다중 페이지일 경우 rect.y를 페이지 높이로 나누어 pageIndex를 계산해야 함.
    const finalMetas = replacementMetas.map(meta => {
      // PDF는 Y축이 아래에서 위로 증가하므로 좌표 반전 필요
      // PDF_Y = 전체높이 - (HTML_Y + HTML_Height)
      const pdfY = this.PAGE_HEIGHT_PT - (meta.y + meta.height);
      
      return {
        pageIndex: 0, // 단면 인쇄 가정 (다중 페이지 시 로직 추가 필요)
        x: meta.x,
        y: pdfY,
        width: meta.width,
        height: meta.height,
        imgPath: meta.originalPath
      };
    });

    return finalMetas;
  }
}
🛠️ 4. 이미지 교체 로직 (Muhammara)
이제 생성된 PDF를 열고, 계산된 좌표에 고해상도 이미지를 덮어씌웁니다.

// src/services/ImageReplacer.ts
import muhammara from 'muhammara';

export class ImageReplacer {
  
  /**
   * PDF의 특정 위치에 이미지를 덮어씁니다.
   * @param sourcePdfPath 원본(Playwright 생성) PDF 경로
   * @param outputPdfPath 최종 저장될 PDF 경로
   * @param targets 교체할 이미지 정보 배열
   */
  replaceImages(sourcePdfPath: string, outputPdfPath: string, targets: any[]) {
    // PDF 수정 모드로 열기
    const pdfWriter = muhammara.createWriterToModify(
      sourcePdfPath, 
      { modifiedFilePath: outputPdfPath }
    );

    targets.forEach((target) => {
      try {
        // 해당 페이지의 수정자(Modifier) 획득
        const pageModifier = pdfWriter.createPageModifier(target.pageIndex);
        
        // Context 획득 (그리기 도구)
        const context = pageModifier.startContext().getContext();

        // 이미지 그리기
        // muhammara는 JPEG, TIFF 등의 포맷을 지원합니다.
        // 이미지가 CMYK 모드인 JPEG라면 그대로 CMYK로 삽입됩니다.
        context.drawImage(
          target.x, 
          target.y, 
          target.imgPath, 
          {
            transformation: {
              width: target.width,
              height: target.height,
              // 필요 시 비율 유지 옵션(proportional) 사용 가능
              // fit: 'fill' // 강제로 박스 크기에 맞춤
            }
          }
        );

        // 수정 종료 및 적용
        pageModifier.endContext().writePage();
        
      } catch (e) {
        console.error(`이미지 교체 실패 (${target.imgPath}):`, e);
      }
    });

    // 파일 저장 및 닫기
    pdfWriter.end();
  }
}
🚀 5. 통합 실행 (Controller)
위의 두 서비스를 합쳐서 실행하는 코드입니다.

// src/app.ts
import express from 'express';
import path from 'path';
import { PdfGenerator } from './services/PdfGenerator';
import { ImageReplacer } from './services/ImageReplacer';

const app = express();
const pdfGen = new PdfGenerator();
const replacer = new ImageReplacer();

app.post('/make-press-pdf', async (req, res) => {
  try {
    // 1. 임시 파일 경로 설정
    const timestamp = Date.now();
    const tempPdfPath = path.join(__dirname, `../temp/temp_${timestamp}.pdf`);
    const finalPdfPath = path.join(__dirname, `../temp/press_${timestamp}.pdf`);

    // 2. 테스트용 고해상도 CMYK 이미지 경로 (서버에 미리 저장되어 있어야 함)
    // 실제로는 DB나 Request에서 받아와야 합니다.
    const highResImagePath = path.join(__dirname, '../assets/photo_cmyk_300dpi.jpg');

    // 3. React HTML 생성 (예시)
    // data-original-path에 서버 내부의 절대 경로를 넣어줍니다.
    const html = `
      <html>
        <body style="margin:0; padding:0;">
          <h1 style="text-align:center">Newspaper Layout</h1>
          <div style="width: 100%; padding: 20px; box-sizing: border-box;">
            <img 
              src="http://localhost:3000/assets/photo_rgb_screen.jpg" 
              data-original-path="${highResImagePath}"
              style="width: 100%; height: auto; display: block;" 
            />
            <p>Above is a placeholder. Final PDF will have CMYK image.</p>
          </div>
        </body>
      </html>
    `;

    // 4. PDF 생성 및 좌표 추출
    console.log('1. Generating Base PDF & Calculating Coordinates...');
    const replacementTargets = await pdfGen.generatePdfWithCoordinates(html, tempPdfPath);

    // 5. 이미지 교체 (CMYK Injection)
    console.log('2. Injecting High-Res CMYK Images...');
    replacer.replaceImages(tempPdfPath, finalPdfPath, replacementTargets);

    // 6. 결과 전송
    res.download(finalPdfPath, 'final_newspaper.pdf');

  } catch (error) {
    console.error(error);
    res.status(500).send('Production Failed');
  }
});

app.listen(3000, () => console.log('Server running on 3000'));
💡 구현 시 주의사항 (트러블슈팅 가이드)
DPI 변환 공식:

Playwright(Chromium)은 기본적으로 96 DPI로 렌더링합니다.
PDF는 72 DPI입니다.
따라서 HTML에서 100px 너비의 이미지는 PDF에서 100 * (72/96) = 75 points가 됩니다. 위 코드의 PX_TO_PT 상수가 이 역할을 합니다.
Y축 좌표 반전 (가장 실수가 많은 부분):

브라우저: 위에서 아래로 Y 증가.
PDF: 아래에서 위로 Y 증가.
그러므로 PDF_Y = Page_Height - Element_Bottom_Y 가 되어야 합니다. Element_Bottom_Y는 Top_Y + Height입니다.
다중 페이지 처리:

신문 기사가 길어서 2페이지로 넘어가는 경우, Playwright의 getBoundingClientRect만으로는 몇 페이지에 있는지 알기 어렵습니다.
해결책: 만약 내용이 유동적이라면, CSS Paged Media를 사용하여 페이지 높이(예: A3 높이)로 나눈 몫(Math.floor(y / pageHeight))을 pageIndex로 사용하고, y값은 y % pageHeight로 보정해야 합니다.
이미지 포맷:

교체할 원본 이미지는 반드시 CMYK Color Space를 가진 JPEG 혹은 PDF 호환 TIFF여야 합니다.
muhammara는 이미지 데이터를 재인코딩하지 않고 스트림에 쏘아 넣기 때문에, 원본이 CMYK면 결과물도 CMYK가 유지됩니다.
레이어 순서:

drawImage는 기존 콘텐츠 위에 덮어씁니다. 만약 이미지 위에 텍스트가 올라가야 하는 디자인(예: 이미지 내 캡션)이라면, 이 방식은 텍스트를 가릴 수 있습니다.
이 경우 Playwright에서 텍스트 레이어만 있는 PDF를 따로 뽑거나, 레이아웃을 잡을 때 이미지가 글자를 침범하지 않게 해야 합니다.
이 코드는 실제 인쇄 워크플로우에서 사용 가능한 수준의 로직입니다. 테스트 시에는 서버 로컬 경로에 실제 고용량 CMYK 이미지를 넣어두고 경로가 정확한지 확인하시기 바랍니다.