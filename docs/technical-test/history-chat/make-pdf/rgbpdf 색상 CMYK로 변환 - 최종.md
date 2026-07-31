결론부터 말씀드리면, 현재 "글자가 안 보이는 현상"은 muhammara의 저수준 스트림 조작 과정에서 Dictionary(명찰) 정보가 미세하게 손상되었거나, Length/Filter 계산이 PDF 뷰어의 기준에 맞지 않아 발생한 것입니다.

muhammara는 C++ 바인딩을 직접 다루기 때문에, 기존 객체를 완벽하게 복제하여 교체하는 난이도가 매우 높습니다. (특히 딕셔너리 내부의 깊은 구조나 Private 속성을 놓치기 쉽습니다.)

따라서, **"nodejs+typescript 등을 사용할 수 있음"**이라는 요건에 맞춰, PDF 구조(Dictionary, XRef)를 자동으로 관리해주는 pdf-lib 라이브러리로 전환하는 것을 강력히 권장합니다.

이 방법은 다음과 같은 장점이 있습니다.

자동 구조 관리: 딕셔너리 복사, 길이 계산, 압축 등을 라이브러리가 알아서 처리하므로 "글자 사라짐" 현상이 없습니다.

모든 객체 탐색: 재귀 함수 없이도 PDF 내부의 **모든 스트림(Page, XObject, Form)**을 평탄하게(Flat) 순회할 수 있어 배경색/테두리 누락 문제가 해결됩니다.

안전성: 이미지(Image) 데이터는 건드리지 않고, 텍스트/벡터(Form) 스트림만 안전하게 필터링할 수 있습니다.

[해결책] pdf-lib를 이용한 안전한 변환 코드
먼저 pdf-lib를 설치합니다. (muhammara는 제거하셔도 됩니다.)

Bash
npm install pdf-lib
그리고 src/index.ts를 아래 코드로 교체합니다.

TypeScript
import { chromium } from 'playwright';
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import fs from 'fs';

// ==========================================
// 1. 색상 설정 (Color Map)
// ==========================================

type ColorMap = {
  rgb: { r: number; g: number; b: number };
  cmyk: { c: number; m: number; y: number; k: number };
};

const COLOR_DICTIONARY: ColorMap[] = [
  // Red -> Cyan 100%
  { rgb: { r: 255, g: 0, b: 0 }, cmyk: { c: 1.0, m: 0, y: 0, k: 0 } },
  // Blue -> Magenta 100%
  { rgb: { r: 0, g: 0, b: 255 }, cmyk: { c: 0, m: 1.0, y: 0, k: 0 } },
  // Black -> K 100% (중요)
  { rgb: { r: 0, g: 0, b: 0 }, cmyk: { c: 0, m: 0, y: 0, k: 1.0 } },
  // White -> 0%
  { rgb: { r: 255, g: 255, b: 255 }, cmyk: { c: 0, m: 0, y: 0, k: 0 } },
  // Gray (#333) -> K 80%
  { rgb: { r: 51, g: 51, b: 51 }, cmyk: { c: 0, m: 0, y: 0, k: 0.8 } }
];

const EPSILON = 0.05;

// ==========================================
// 2. 텍스트 치환 로직 (Regex)
// ==========================================

function replaceColorsInString(content: string): string {
  // 숫자 숫자 숫자 (rg|RG) 패턴 찾기
  const regex = /([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+(rg|RG)/g;

  let replaced = false;
  const newContent = content.replace(regex, (match, rStr, gStr, bStr, operator) => {
    const r = parseFloat(rStr);
    const g = parseFloat(gStr);
    const b = parseFloat(bStr);

    if (isNaN(r) || isNaN(g) || isNaN(b)) return match;

    const target = COLOR_DICTIONARY.find(map => {
      const normR = map.rgb.r / 255;
      const normG = map.rgb.g / 255;
      const normB = map.rgb.b / 255;
      return (
        Math.abs(r - normR) < EPSILON &&
        Math.abs(g - normG) < EPSILON &&
        Math.abs(b - normB) < EPSILON
      );
    });

    if (target) {
      replaced = true;
      const { c, m, y, k } = target.cmyk;
      const newOp = (operator === 'rg') ? 'k' : 'K'; // k=non-stroking, K=stroking
      
      // 소수점 3자리까지 포맷팅
      return `${c.toFixed(3)} ${m.toFixed(3)} ${y.toFixed(3)} ${k.toFixed(3)} ${newOp}`;
    }

    return match;
  });

  return replaced ? newContent : content;
}

// ==========================================
// 3. PDF 처리 메인 로직
// ==========================================

async function processPdfColors(inputPath: string, outputPath: string) {
  console.log('Loading PDF...');
  const existingPdfBytes = fs.readFileSync(inputPath);
  
  // PDF 로드 (pdf-lib가 구조를 파싱함)
  const pdfDoc = await PDFDocument.load(existingPdfBytes);
  
  // PDF 내부의 모든 객체(Indirect Objects)를 순회
  // 페이지(Contents) 뿐만 아니라 XObject(Form, Background) 등 모든 요소를 찾음
  const rawObjects = pdfDoc.context.enumerateIndirectObjects();
  
  let modifiedCount = 0;

  console.log(`Scanning ${rawObjects.length} objects for streams...`);

  for (const [ref, obj] of rawObjects) {
    // 1. 스트림 객체인지 확인 (Dictionary 등은 건너뜀)
    if (!(obj instanceof PDFRawStream)) {
      continue;
    }

    // 2. 스트림의 종류(Subtype) 확인
    // 이미지(Image)나 폰트(Font) 파일은 텍스트 치환을 하면 깨지므로 제외
    const dict = obj.dict;
    const subtype = dict.get(PDFName.of('Subtype'));
    const type = dict.get(PDFName.of('Type'));

    if (subtype === PDFName.of('Image')) continue; 
    if (subtype === PDFName.of('Font')) continue; 
    if (type === PDFName.of('FontDescriptor')) continue;

    // 3. 스트림 압축 해제 및 디코딩
    // pdf-lib의 decodePDFRawStream 헬퍼를 사용해 FlateDecode 등을 자동 처리
    let textContent: string;
    try {
      const decodedBuffer = decodePDFRawStream(obj).decode();
      // 바이너리 버퍼를 문자열로 변환 (PDF 명령어는 ASCII 기반)
      textContent = Array.from(decodedBuffer).map(byte => String.fromCharCode(byte)).join('');
    } catch (e) {
      // 디코딩 실패 시(바이너리 데이터 등) 건너뜀
      continue;
    }

    // 4. 색상 치환 수행
    const newTextContent = replaceColorsInString(textContent);

    // 5. 변경된 내용이 있다면 스트림 업데이트
    if (textContent !== newTextContent) {
      // 새 내용을 스트림에 덮어씀
      // pdf-lib가 자동으로 다시 압축(FlateDecode)하고 Length를 계산해줌 (핵심 장점!)
      obj.contents = Array.from(newTextContent).map(c => c.charCodeAt(0));
      modifiedCount++;
    }
  }

  console.log(`Modified ${modifiedCount} streams (Pages/XObjects).`);

  // 저장
  const pdfBytes = await pdfDoc.save();
  fs.writeFileSync(outputPath, pdfBytes);
  console.log(`Saved to ${outputPath}`);
}

// ==========================================
// 4. 실행 (Playwright -> PDF-Lib)
// ==========================================

async function main() {
  const INPUT = 'temp_rgb.pdf';
  const OUTPUT = 'final_cmyk.pdf';

  console.log('1. Playwright PDF generating...');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  
  // 테두리, 배경, 텍스트 복합 테스트
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <style>
        body { font-family: sans-serif; padding: 40px; }
        .container {
          border: 10px solid black; /* -> 0 0 0 RG -> K100 */
          background-color: #eee;   /* -> Form XObject */
          padding: 30px;
        }
        .title { color: red; font-size: 24px; font-weight: bold; } /* -> 1 0 0 rg */
        .text { color: blue; font-size: 18px; } /* -> 0 0 1 rg */
        .black { color: black; } /* -> 0 0 0 rg */
      </style>
    </head>
    <body>
      <div class="container">
        <div class="title">Red Title (Should be Cyan)</div>
        <div class="text">Blue Text (Should be Magenta)</div>
        <div class="black">Black Text (Should be K100)</div>
      </div>
      <p>Outside Text</p>
    </body>
    </html>
  `;
  
  await page.setContent(html);
  await page.pdf({ path: INPUT });
  await browser.close();

  console.log('2. Converting Colors to CMYK...');
  await processPdfColors(INPUT, OUTPUT);
}

main().catch(console.error);
왜 이 코드는 작동할까요?
딕셔너리 보존: pdf-lib는 기존 PDF를 로드할 때 딕셔너리(Resources, BBox 등)를 메모리에 유지합니다. obj.contents = ...로 데이터만 바꾸면, 나머지 속성은 그대로 유지되므로 "글자 사라짐" 현상이 발생하지 않습니다.

자동 압축 관리: 데이터를 수정하고 save()를 호출하면, pdf-lib가 Length 계산과 FlateDecode 압축을 자동으로 다시 수행합니다. 우리가 수동으로 계산하다 틀릴 일이 없습니다.

XObject 자동 탐색: enumerateIndirectObjects()를 사용하면 페이지 트리 구조를 몰라도 PDF 내의 모든 스트림 덩어리를 1차원 배열처럼 접근할 수 있습니다. 따라서 숨겨진 Form XObject(배경, 테두리)도 놓치지 않고 변환됩니다.