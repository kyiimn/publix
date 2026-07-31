Playwright의 page.pdf() 함수 자체에는 **"DPI를 300으로 설정"**하는 단순한 옵션이 없습니다. 왜냐하면 PDF 포맷 자체는 기본적으로 벡터(Vector) 기반이며, PDF의 좌표계는 **72 DPI (1 point = 1/72 inch)**로 고정되어 있기 때문입니다.

하지만 **"결과물이 흐릿해 보이지 않게(고해상도로) 만드는 방법"**은 확실히 존재합니다. 특히 인쇄용 데이터 생성 시 래스터(비트맵) 요소(이미지, 그림자, 캔버스 등)의 해상도를 높이는 것이 핵심입니다.

다음 3가지 전략을 사용하여 해상도를 강제로 올릴 수 있습니다.

방법 1: deviceScaleFactor 활용 (가장 추천)
이 옵션은 브라우저에게 "나는 레티나(Retina) 디스플레이 같은 고밀도 화면이다"라고 속이는 것입니다. 이를 통해 브라우저는 더 높은 해상도의 래스터 이미지를 렌더링합니다.

기본값: 1.0 (일반 모니터)
인쇄용 추천: 2.0 ~ 4.0 (4.0 설정 시 약 300~400 DPI급 효과)
// 브라우저 실행 시점이 아닌, Context 생성 시점에 설정합니다.
const browser = await chromium.launch();
const context = await browser.newContext({
  deviceScaleFactor: 4 // 1=72/96dpi, 2=Retina(약 192dpi), 4=High-End Print(약 384dpi)
});
const page = await context.newPage();

// ... 이후 PDF 생성 로직 ...
효과:

CSS box-shadow, border-radius 등의 렌더링이 매우 매끄러워집니다.
<canvas> 태그나 비트맵 이미지가 훨씬 선명하게 PDF에 포함됩니다.
방법 2: 대형 이미지 소스 + CSS 축소 (HTML/CSS 레벨)
인쇄용 이미지의 기본 원칙입니다. 브라우저에 표시되는 크기보다 원본 이미지 소스가 훨씬 커야 합니다.

원리: 브라우저가 렌더링할 때 이미지를 다운샘플링(압축)하지 않도록 유도합니다.

<img src="photo_300px.jpg" style="width: 300px;" />

<img src="photo_1200px.jpg" style="width: 300px;" />
주의: 앞서 답변드린 "Image Replacement (이미지 교체)" 방식을 사용하신다면, 이 방법은 무시하셔도 됩니다. 어차피 최종 단계에서 최고 화질의 CMYK 이미지로 덮어씌워지기 때문입니다. 하지만 교체하지 않는 로고, 광고 배너, 그래프 등은 이 방식을 따라야 합니다.

방법 3: 뷰포트 뻥튀기 (Hack)
deviceScaleFactor가 먹히지 않는 특수한 경우(일부 캔버스 라이브러리 등)에 사용하는 방법입니다. 페이지 크기를 물리적으로 키워서 렌더링한 뒤, PDF 저장 시 축소시키는 개념입니다.

CSS에서 페이지 크기를 2배로 설정 (zoom: 2 또는 transform: scale(2))
Playwright PDF 옵션에서 scale을 조절하거나, 용지 크기를 2배로 설정 후 인쇄소에서 축소 인쇄.
*이 방법은 좌표 계산이 복잡해지므로 **방법 1(deviceScaleFactor)*이 훨씬 깔끔합니다.

🚀 종합 솔루션 코드 (PDF 생성 부분 수정)
이전에 작성해 드린 코드에서 PdfGenerator 클래스를 다음과 같이 수정하면 고해상도 렌더링이 가능합니다.

// src/services/PdfGenerator.ts 수정본
import { chromium } from 'playwright';

export class PdfGenerator {
  // ... 기존 상수 유지 ...

  async generatePdfWithCoordinates(html: string, outputPath: string) {
    const browser = await chromium.launch();
    
    // [중요] deviceScaleFactor를 4로 설정하여 고해상도(Retina급 이상) 렌더링 유도
    const context = await browser.newContext({
      deviceScaleFactor: 4, 
      // viewport는 A3 비율에 맞게 넉넉하게 잡는 것이 좋습니다.
      viewport: { width: 1500, height: 2000 } 
    });
    
    const page = await context.newPage();
    
    await page.setContent(html, { waitUntil: 'networkidle' });

    // ... 좌표 추출 로직 (기존과 동일) ...
    // deviceScaleFactor가 바뀌어도 getBoundingClientRect 좌표값은 CSS 픽셀 기준이므로
    // 기존 좌표 계산 로직을 그대로 사용해도 됩니다.

    await page.pdf({
      path: outputPath,
      format: 'A3',
      printBackground: true,
      // scale: 1 // 필요 시 미세 조정
    });

    await browser.close();
    // ... 리턴 로직 ...
  }
}
💡 요약: 인쇄소 납품을 위한 전략
텍스트/선: PDF는 벡터이므로 Playwright에서 DPI 설정과 무관하게 항상 **무한 해상도(깨끗함)**를 유지합니다. (단, 폰트가 잘 임베딩 되었는지 확인 필요)
일반 이미지/그래프: deviceScaleFactor: 4 + 고해상도 소스 이미지를 사용하십시오.
핵심 사진(기사 사진): 앞서 구현한 Image Replacement(muhammara) 방식을 사용하여 Playwright의 렌더링 한계를 완전히 우회하고 원본 TIFF/JPG를 심으십시오.
이 조합이면 오프셋 인쇄에서도 깨지지 않는 선명한 결과를 얻을 수 있습니다.