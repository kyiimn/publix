import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import fs from 'fs';
import { ColorMap } from 'layout-element';

const EPSILON = 0.05;

// ==========================================
// 2. 텍스트 치환 로직 (Regex)
// ==========================================
function replaceColorsInString(content: string, colorDict: ColorMap[]): string {
  const regex = /([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+(rg|RG)/g;

  // 문자열 내에서 색상 패턴을 찾아 교체
  return content.replace(regex, (match, rStr, gStr, bStr, operator) => {
    const r = parseFloat(rStr);
    const g = parseFloat(gStr);
    const b = parseFloat(bStr);

    if (isNaN(r) || isNaN(g) || isNaN(b)) return match;

    const target = colorDict.find(map => {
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
      const { c, m, y, k } = target.cmyk;
      const newOp = (operator === 'rg') ? 'k' : 'K';
      return `${c.toFixed(3)} ${m.toFixed(3)} ${y.toFixed(3)} ${k.toFixed(3)} ${newOp}`;
    }

    return match;
  });
}

// ==========================================
// 3. PDF 처리 메인 로직
// ==========================================

async function processConvertColor(inputPath: string, outputPath: string, colorDict: ColorMap[]) {
  console.log('Loading PDF...');
  const existingPdfBytes = fs.readFileSync(inputPath);

  // PDF 로드
  const pdfDoc = await PDFDocument.load(existingPdfBytes);

  // 모든 Indirect Objects 순회
  const rawObjects = pdfDoc.context.enumerateIndirectObjects();

  let modifiedCount = 0;

  console.log(`Scanning ${rawObjects.length} objects...`);

  for (const [ref, obj] of rawObjects) {
    // 1. 스트림 객체인지 확인
    if (!(obj instanceof PDFRawStream)) {
      continue;
    }

    const dict = obj.dict;
    const subtype = dict.get(PDFName.of('Subtype'));
    const type = dict.get(PDFName.of('Type'));

    // 2. 이미지나 폰트는 제외 (텍스트 치환 시 데이터 손상 위험)
    if (subtype === PDFName.of('Image')) continue;
    if (subtype === PDFName.of('Font')) continue;
    if (type === PDFName.of('FontDescriptor')) continue;

    // 3. 디코딩 (압축 해제)
    let textContent: string;
    try {
      const decodedBuffer = decodePDFRawStream(obj).decode();
      // Binary Buffer -> String (Latin1/Binary 보존)
      textContent = Array.from(decodedBuffer).map(byte => String.fromCharCode(byte)).join('');
    } catch (e) {
      // 디코딩 실패 시 패스
      continue;
    }

    // 4. 내용 치환
    const newTextContent = replaceColorsInString(textContent, colorDict);

    // 5. 변경된 경우: 기존 객체를 새 스트림으로 교체 (Assign)
    if (textContent !== newTextContent) {
      // (1) 새 데이터 준비 (String -> Uint8Array)
      const newBytes = new Uint8Array(newTextContent.length);
      for (let i = 0; i < newTextContent.length; i++) {
        newBytes[i] = newTextContent.charCodeAt(i);
      }

      // (2) 새 스트림 생성 (이 시점에는 Length와 Filter만 자동으로 설정됨)
      const newStream = pdfDoc.context.flateStream(newBytes);

      // (3) [핵심 수정] 기존 딕셔너리의 속성들을 새 스트림으로 하나씩 복사
      // dict.clone()을 쓰지 않고, entries()를 순회하며 직접 설정합니다.
      obj.dict.entries().forEach(([key, value]) => {
        // Length와 Filter는 이미 flateStream()이 새로 계산해서 넣었으므로 덮어쓰지 않음
        if (key !== PDFName.of('Length') && key !== PDFName.of('Filter')) {
          newStream.dict.set(key, value);
        }
      });

      // (4) 기존 참조(ref)가 가리키는 객체를 새 스트림으로 교체
      pdfDoc.context.assign(ref, newStream);

      modifiedCount++;
    }
  }

  console.log(`Modified ${modifiedCount} streams (Pages/XObjects).`);

  // 저장
  const pdfBytes = await pdfDoc.save();
  fs.writeFileSync(outputPath, pdfBytes);
  console.log(`Saved to ${outputPath}`);
}

export { processConvertColor };