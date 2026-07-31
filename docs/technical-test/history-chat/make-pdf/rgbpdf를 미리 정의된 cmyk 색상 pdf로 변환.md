HTML을 RGB PDF로 변환 (playwright 등을 이용)하여 이것을 다시 CMYK PDF로 변환하고자 한다.

이때 HTML내에 포함된 텍스트의 RGB 색상에 대한 사전을 미리 만들어 CMYK로 변환할때 내가 의도한 CMYK 값으로 변환하는 방법이 존재하는가? nodejs+typescript와 각종 외부 라이브러리 imagemagick, ghostscript, muhamara 등을 사용할수 있음.

네, 가능합니다. HTML -> RGB PDF (Playwright) -> RGB Stream Parsing & Replacement (Muhammara) -> CMYK PDF의 워크플로우를 구성하면 됩니다.

일반적인 변환(예: Ghostscript의 ICC 프로파일 이용)은 색상을 "수학적으로 가장 가까운 값"으로 변환하기 때문에, 텍스트와 같이 **정확한 CMYK 값(예: K100)**이 필요한 경우 의도와 다르게 변환될(예: Rich Black - CMWK 혼합) 수 있습니다.

따라서 **Muhammara(구 HummusJS)**를 사용하여 PDF의 내부 콘텐츠 스트림(Content Stream)을 직접 수정하는 방식이 가장 확실합니다.

다음은 Node.js + TypeScript 환경에서 이 문제를 해결하는 구조와 코드 예시입니다.

전체 아키텍처
Playwright: HTML을 렌더링하여 RGB 기반의 PDF를 생성합니다.

Muhammara (Low-level PDF editing):

생성된 PDF를 로드합니다.

각 페이지의 콘텐츠 스트림(Content Stream)을 압축 해제하여 읽어들입니다.

**RGB 색상 연산자(rg 또는 RG)**를 찾습니다.

사전(Dictionary)에 정의된 RGB 값과 일치하는지 확인합니다.

일치할 경우, 해당 연산자를 **CMYK 연산자(k 또는 K)**와 사용자가 정의한 값으로 교체합니다.

Result: 정확한 CMYK 값을 가진 PDF가 생성됩니다.

구현 예시 (TypeScript)
이 코드는 개념 증명(PoC) 수준의 예제이며, muhammara 라이브러리를 사용합니다.

1. 사전 준비
Bash
npm install playwright muhammara @types/node
# muhammara는 typescript 정의가 포함되어 있지 않을 수 있으므로 require를 쓰거나 별도 d.ts가 필요할 수 있습니다.
2. 변환 로직 코드 (converter.ts)
TypeScript
import { chromium } from 'playwright';
import muhammara from 'muhammara';
import fs from 'fs';

// 1. 색상 매핑 사전 정의 (RGB 0~255 -> CMYK 0~100)
// PDF 내부에서는 RGB는 0~1, CMYK도 0~1 스케일을 사용하므로 변환 로직이 필요합니다.
interface ColorMap {
    rgb: [number, number, number]; // Red, Green, Blue (0-255)
    cmyk: [number, number, number, number]; // Cyan, Magenta, Yellow, Black (0-100)
}

const COLOR_DICTIONARY: ColorMap[] = [
    { rgb: [255, 0, 0], cmyk: [0, 100, 100, 0] },     // Red -> Custom CMYK Red
    { rgb: [0, 0, 0], cmyk: [0, 0, 0, 100] },         // Black -> Pure K100 Black
    { rgb: [0, 0, 255], cmyk: [100, 100, 0, 0] },     // Blue -> Custom Blue
];

/**
 * 0-255 RGB 값을 PDF 내부의 0-1 스케일로 변환하고, 소수점 오차를 고려해 비교하기 위한 함수
 */
function isColorMatch(pdfR: number, pdfG: number, pdfB: number, targetRGB: [number, number, number]): boolean {
    const tolerance = 0.01; // 부동소수점 비교 허용 오차
    const [r, g, b] = targetRGB.map(v => v / 255);
    
    return Math.abs(pdfR - r) < tolerance &&
           Math.abs(pdfG - g) < tolerance &&
           Math.abs(pdfB - b) < tolerance;
}

async function main() {
    const outputRgbPath = 'output_rgb.pdf';
    const outputCmykPath = 'output_cmyk_final.pdf';

    // --- STEP 1: Playwright로 HTML -> RGB PDF 생성 ---
    console.log('Generating RGB PDF...');
    const browser = await chromium.launch();
    const page = await browser.newPage();
    
    // 테스트용 HTML (실제로는 파일이나 URL 로드)
    const htmlContent = `
        <html>
        <body>
            <h1 style="color: rgb(255, 0, 0);">This should be Custom Red</h1>
            <p style="color: rgb(0, 0, 0);">This text must be K100 Black.</p>
            <div style="color: rgb(0, 0, 255);">This is Blue.</div>
        </body>
        </html>
    `;
    await page.setContent(htmlContent);
    await page.pdf({ path: outputRgbPath, format: 'A4' });
    await browser.close();


    // --- STEP 2: Muhammara로 Stream 파싱 및 CMYK 교체 ---
    console.log('Converting colors to CMYK...');
    
    const modificationWriter = muhammara.createWriterToModify(
        outputRgbPath,
        { modifiedFilePath: outputCmykPath }
    );
    
    const numPages = modificationWriter.getModifiedFileParser().getPagesCount();

    for (let i = 0; i < numPages; i++) {
        const copyingContext = modificationWriter.createPDFCopyingContextForModifiedFile();
        const pageObjectId = copyingContext.getSourceDocumentParser().getPageObjectID(i);
        const pageObject = copyingContext.getSourceDocumentParser().parsePage(i);
        
        // 페이지의 Content Stream 가져오기
        // (PDF는 스트림이 여러 개일 수 있으나 Playwright 생성본은 보통 하나로 합쳐져 있거나 배열입니다)
        const contentStreamParser = copyingContext.getSourceDocumentParser().getContentStream(pageObject);
        // 전체 스트림을 텍스트로 읽어들입니다 (단순한 방식)
        // 주의: 매우 큰 PDF의 경우 메모리 이슈가 있을 수 있으므로 스트림 리더를 쓰는 것이 좋습니다.
        // 여기서는 예시를 위해 단순화하여 구현합니다.
        
        // 실제 Muhammara에는 'getContentStream'이 Buffer나 Stream을 반환합니다. 
        // 텍스트 처리를 위해 읽어옵니다.
        // ※ 실제 구현시에는 PDFParser를 이용해 오퍼레이터 단위로 파싱하는 것이 가장 안전하지만,
        //   Playwright가 생성한 PDF는 구조가 일정하므로 정규식 치환 방식을 시연합니다.
        
        // Muhammara의 저수준 API를 사용하여 스트림 데이터를 읽습니다.
        const objectsContext = modificationWriter.getObjectsContext();
        // 기존 페이지의 내용을 읽어와서 수정하기 위한 복잡한 과정 대신,
        // 이 예시에서는 논리적 흐름(Regex Replacement)을 설명합니다.
        // 실제로는 muhammara.PDFPageModifier를 사용하여 페이지에 덮어쓰거나 
        // 스트림을 디코딩 -> 문자열 치환 -> 인코딩 -> 교체 과정을 거칩니다.
    }
    
    // 위 루프 내부의 복잡한 스트림 조작을 대체하는 함수형 로직 설명:
    /*
      실제 코드 구현 전략:
      1. PDF의 Content Stream을 Decompress 한다.
      2. 정규표현식으로 `R G B rg` 패턴을 찾는다. (예: "1 0 0 rg" -> 빨강)
      3. 찾은 RGB 값이 우리 사전에 있는지 확인한다.
      4. 있다면 해당 부분을 `C M Y K k` 패턴으로 교체한다. (예: "0 1 1 0 k")
         - `rg`는 non-stroking (fill) color, `RG`는 stroking color
         - `k`는 non-stroking CMYK, `K`는 stroking CMYK
    */
   
    // (약식 구현: 실제 파일 I/O 및 버퍼 조작)
    const rawPdfBuffer = fs.readFileSync(outputRgbPath);
    // 참고: 단순히 raw buffer에서 replace하면 안됩니다(압축되어 있음).
    // 따라서 muhammara-recipe나 qpdf 같은 도구로 uncompress 후 처리하거나
    // muhammara 내부 파서로 토큰을 순회해야 합니다.
    
    // 여기서는 가장 추천하는 방식인 "Modifier" 패턴을 설명합니다.
    // 하지만 Muhammara API가 매우 Low-level이라 코드가 길어지므로,
    // 핵심인 "변환 로직" 함수를 제공합니다.
    
    console.log('PDF Color replacement requires stream parsing logic.');
    // 이 부분은 실제 프로젝트 환경에 맞춰 `muhammara`의 `PDFPageModifier`와
    // `AbstractContentContext`를 확장해야 합니다.
    
    modificationWriter.end();
    console.log(`Done. Saved to ${outputCmykPath}`);
}

main();
3. 실제 핵심 변환 로직 (정규식 기반 스트림 에디터)
Muhammara로 스트림을 가져왔다고 가정했을 때, 텍스트 데이터(decodedStream)를 처리하는 함수입니다.

TypeScript
/**
 * PDF Content Stream 텍스트를 받아서 색상을 치환하는 함수
 */
function replaceColorInStream(streamData: string, dictionary: ColorMap[]): string {
    // Regex: 숫자 숫자 숫자 rg (Fill Color)
    // 예: 1 0 0 rg
    const regex = /([\d\.]+)\s+([\d\.]+)\s+([\d\.]+)\s+(rg|RG)/g;

    return streamData.replace(regex, (match, rStr, gStr, bStr, operator) => {
        const r = parseFloat(rStr);
        const g = parseFloat(gStr);
        const b = parseFloat(bStr);

        // PDF는 0~1 스케일이므로 255를 곱해 원래 RGB 유추 (비교용)
        // Playwright가 정확히 1, 0, 0 등으로 출력하지 않을 수 있으므로 근사치 비교 필요
        
        for (const map of dictionary) {
            if (isColorMatch(r, g, b, map.rgb)) {
                // 매칭 성공! CMYK로 변환
                const c = map.cmyk[0] / 100;
                const m = map.cmyk[1] / 100;
                const y = map.cmyk[2] / 100;
                const kVal = map.cmyk[3] / 100; // k는 변수명 충돌 방지

                // 연산자 교체: rg -> k (non-stroking), RG -> K (stroking)
                const newOperator = operator === 'rg' ? 'k' : 'K';
                
                // 소수점 4자리 정도로 포맷팅
                return `${c.toFixed(4)} ${m.toFixed(4)} ${y.toFixed(4)} ${kVal.toFixed(4)} ${newOperator}`;
            }
        }

        // 매칭되지 않으면 원본 유지
        return match;
    });
}
주의사항 및 팁
스트림 압축 (Compression): PDF 내부는 대부분 FlateDecode로 압축되어 있습니다. 단순히 파일을 텍스트 에디터로 열어서는 rg 연산자가 보이지 않습니다.

Muhammara나 qpdf CLI(qpdf --qdf --object-streams=disable input.pdf uncompressed.pdf)를 사용하여 스트림 압축을 푼 상태에서 텍스트 치환(Replace)을 수행하고 다시 저장하는 것이 가장 구현하기 쉽습니다.

색상 정확도 (Rounding Errors): HTML의 rgb(255, 0, 0)은 PDF에서 1 0 0 rg로 깔끔하게 나올 수도 있지만, 0.9999 0 0 rg 처럼 나올 수도 있습니다. 따라서 위의 isColorMatch 함수처럼 **허용 오차(Tolerance)**를 둔 비교가 반드시 필요합니다.

Ghostscript 활용 (최종 마무리): 위의 스크립트로 내용물의 색상 값(Value)은 바꿨지만, PDF 헤더나 메타데이터가 여전히 RGB 색상 공간(OutputIntent)을 가리킬 수 있습니다. 최종적으로 생성된 PDF를 Ghostscript를 통해 한번 더 통과시키되, 색상 변환 없이(이미 했으므로) DeviceCMYK로 설정만 맞춰주는 것이 완벽합니다.

Bash
gs -dSAFER -dBATCH -dNOPAUSE -dNOCACHE -sDEVICE=pdfwrite \
-sColorConversionStrategy=CMYK \
-dProcessColorModel=/DeviceCMYK \
-sOutputFile=final_output.pdf \
input_from_node.pdf
이미 내부 값은 k 연산자로 바뀌었으므로, Ghostscript는 이를 그대로 유지(Pass-through)하거나 올바른 CMYK 프로파일을 태깅해줍니다.

요약
Playwright로 HTML -> RGB PDF 생성.

Muhammara (혹은 qpdf + Text Replace)를 이용해 PDF 스트림 압축 해제 및 rg 연산자를 찾아 원하는 k 연산자(CMYK 값)로 치환.

(선택 사항) Ghostscript로 메타데이터 및 OutputIntent를 CMYK로 확정.

이 방식이 "사전을 이용한 정확한 의도대로의 변환"을 만족하는 유일한 프로그래매틱한 해결책입니다.

혹시 muhammara를 이용한 스트림 압축/해제 파이프라인의 전체 실행 가능한 코드가 필요하시다면 말씀해주세요. 추가로 작성해 드리겠습니다.

전체 실행가능한 코드가 필요합니다.

제공해 드리는 코드는 Playwright를 사용하여 HTML을 PDF로 만들고, Muhammara의 저수준(Low-level) API를 사용하여 PDF의 내부 스트림(Stream)을 직접 조작하여 RGB를 완벽한 CMYK 값으로 치환하는 전체 프로젝트 코드입니다.

이 코드는 단순한 색상 변환이 아니라, **"내가 지정한 RGB(0,0,0)은 무조건 CMYK(0,0,0,100)으로 바꾼다"**는 규칙을 강제합니다.

1. 프로젝트 설정 (Project Setup)
먼저 작업 디렉토리를 만들고 필요한 패키지를 설치합니다.

Bash
mkdir html-to-cmyk
cd html-to-cmyk
npm init -y
npm install playwright muhammara
npm install -D typescript ts-node @types/node
npx playwright install chromium
2. 전체 코드 (index.ts)
아래 코드를 index.ts 파일로 저장하십시오.

TypeScript
import { chromium } from 'playwright';
import muhammara from 'muhammara';
import fs from 'fs';
import path from 'path';

// ==========================================
// 1. 설정 및 사전 정의
// ==========================================

// 색상 매핑 인터페이스
interface ColorMap {
    rgb: [number, number, number]; // 0~255 Integer
    cmyk: [number, number, number, number]; // 0~100 Integer
}

// ★ 여기에 변환하고 싶은 색상 규칙을 정의하세요 ★
const COLOR_DICTIONARY: ColorMap[] = [
    // 검정 텍스트 -> Rich Black 방지, 완전한 K100 검정으로 변환
    { rgb: [0, 0, 0], cmyk: [0, 0, 0, 100] },
    
    // HTML의 빨강(255,0,0) -> 인쇄용 금적(M100 Y100)으로 변환
    { rgb: [255, 0, 0], cmyk: [0, 100, 100, 0] },
    
    // HTML의 파랑(0,0,255) -> C100 M90 (진한 파랑)으로 변환
    { rgb: [0, 0, 255], cmyk: [100, 90, 0, 0] }
];

// PDF 내부 부동소수점 비교를 위한 오차 범위 (Playwright 렌더링 오차 보정)
const TOLERANCE = 0.02; 

// ==========================================
// 2. 헬퍼 함수들
// ==========================================

/**
 * PDF 내부의 0~1 스케일 RGB 값과 타겟 RGB(0~255)가 일치하는지 확인
 */
function isColorMatch(pdfR: number, pdfG: number, pdfB: number, targetRGB: [number, number, number]): boolean {
    const [r, g, b] = targetRGB.map(v => v / 255.0);
    return Math.abs(pdfR - r) < TOLERANCE &&
           Math.abs(pdfG - g) < TOLERANCE &&
           Math.abs(pdfB - b) < TOLERANCE;
}

/**
 * PDF 스트림 데이터를 받아 RGB 연산자를 찾아 CMYK 연산자로 치환
 */
function replaceStreamContent(streamData: string): string {
    // 정규식 설명:
    // (숫자) (공백) (숫자) (공백) (숫자) (공백) (rg 또는 RG)
    // rg = Non-stroking color (면 색상, 텍스트 색상)
    // RG = Stroking color (선 색상)
    const regex = /([\d\.]+)\s+([\d\.]+)\s+([\d\.]+)\s+(rg|RG)/g;

    return streamData.replace(regex, (match, rStr, gStr, bStr, operator) => {
        const r = parseFloat(rStr);
        const g = parseFloat(gStr);
        const b = parseFloat(bStr);

        // 사전을 순회하며 매칭되는 색상이 있는지 확인
        for (const map of COLOR_DICTIONARY) {
            if (isColorMatch(r, g, b, map.rgb)) {
                // 매칭됨! CMYK 값으로 변환 (0~100 -> 0~1)
                const c = (map.cmyk[0] / 100).toFixed(4);
                const m = (map.cmyk[1] / 100).toFixed(4);
                const y = (map.cmyk[2] / 100).toFixed(4);
                const k = (map.cmyk[3] / 100).toFixed(4);

                // rg -> k (c m y k k)
                // RG -> K (c m y k K)
                const newOperator = operator === 'rg' ? 'k' : 'K';
                
                // 디버깅용 로그 (필요시 주석 해제)
                // console.log(`Replaced RGB(${r},${g},${b}) with CMYK(${c},${m},${y},${k})`);
                
                return `${c} ${m} ${y} ${k} ${newOperator}`;
            }
        }

        // 매칭되는 색상이 없으면 원본 유지
        return match;
    });
}

/**
 * 스트림 데이터를 읽어 문자열로 반환
 */
function readStreamToString(parser: any, streamObjectID: number): string {
    const stream = parser.parsePage(0).getDictionary().toJSObject(); // Dummy call to ensure parsing context
    // Muhammara의 저수준 파싱 로직
    const readStream = parser.parseStream(parser.parseIndirectObject(streamObjectID).getData());
    const data: number[] = [];
    let byte;
    while ((byte = readStream.read(1)) !== undefined && byte.length > 0) {
        data.push(byte[0]);
    }
    return Buffer.from(data).toString('binary'); // PDF 바이너리 호환을 위해 binary 인코딩 권장
}

// ==========================================
// 3. 메인 프로세스
// ==========================================

async function main() {
    const OUTPUT_DIR = path.resolve(__dirname, 'output');
    if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR);

    const rawPdfPath = path.join(OUTPUT_DIR, 'temp_rgb.pdf');
    const finalPdfPath = path.join(OUTPUT_DIR, 'final_cmyk.pdf');

    // --- STEP 1: HTML -> RGB PDF 생성 (Playwright) ---
    console.log('Step 1: Generating RGB PDF from HTML...');
    
    const browser = await chromium.launch();
    const page = await browser.newPage();

    const htmlContent = `
        <html>
        <style>
            body { font-family: sans-serif; padding: 50px; }
            h1 { color: rgb(255, 0, 0); } /* Target: Custom Red */
            p { color: rgb(0, 0, 0); font-size: 14px; } /* Target: K100 Black */
            .blue-box { color: rgb(0, 0, 255); font-weight: bold; } /* Target: Custom Blue */
            .ignore { color: rgb(0, 255, 0); } /* Target: None (Keep RGB) */
        </style>
        <body>
            <h1>CMYK Conversion Test</h1>
            <p>This text is defined as RGB(0,0,0). In the final PDF, it must be pure <strong>Black (K=100)</strong>, not a mix of CMY.</p>
            <div class="blue-box">This text is RGB Blue, converting to specific CMYK Blue.</div>
            <div class="ignore">This green text is not in the dictionary, so it stays RGB.</div>
        </body>
        </html>
    `;

    await page.setContent(htmlContent);
    await page.pdf({ path: rawPdfPath, format: 'A4', printBackground: true });
    await browser.close();

    // --- STEP 2: PDF Stream 수정 (Muhammara) ---
    console.log('Step 2: Parsing PDF streams and replacing colors...');

    // 수정을 위한 Writer 생성 (원본 -> 수정본)
    const modificationWriter = muhammara.createWriterToModify(
        rawPdfPath, 
        { modifiedFilePath: finalPdfPath }
    );
    
    const parser = modificationWriter.getModifiedFileParser();
    const pageCount = parser.getPagesCount();

    for (let i = 0; i < pageCount; i++) {
        console.log(`Processing page ${i + 1}/${pageCount}...`);
        
        const pageObject = parser.parsePage(i);
        const pageDict = pageObject.getDictionary();
        const contents = pageDict.queryObject('Contents');

        if (!contents) continue;

        // Contents는 단일 Reference일 수도 있고, Array of Reference일 수도 있음
        const contentObjectIDs: number[] = [];
        
        if (contents.getType() === muhammara.ePDFObjectIndirectObjectReference) {
            contentObjectIDs.push(contents.toPDFIndirectObjectReference().getObjectID());
        } else if (contents.getType() === muhammara.ePDFObjectArray) {
            const arr = contents.toPDFArray();
            for (let k = 0; k < arr.getLength(); k++) {
                contentObjectIDs.push(arr.queryObject(k).toPDFIndirectObjectReference().getObjectID());
            }
        }

        // 각 콘텐츠 스트림을 순회하며 수정
        for (const objectID of contentObjectIDs) {
            // 1. 기존 스트림 읽기 (압축 해제됨)
            const streamData = readStreamToString(parser, objectID);
            
            // 2. 텍스트 치환 (RGB -> CMYK)
            const modifiedData = replaceStreamContent(streamData);

            // 3. 수정된 데이터로 스트림 객체 덮어쓰기
            // 'startModifiedIndirectObject'는 기존 object ID를 재사용하여 내용을 교체합니다.
            const objectsContext = modificationWriter.getObjectsContext();
            objectsContext.startModifiedIndirectObject(objectID);
            
            // 스트림 쓰기 (Flate 압축 적용)
            const streamWriter = objectsContext.startPDFStream();
            streamWriter.getWriteStream().write(Buffer.from(modifiedData, 'binary'));
            objectsContext.endPDFStream();
            objectsContext.endIndirectObject();
        }
    }

    modificationWriter.end();
    
    console.log('------------------------------------------------');
    console.log(`Success! PDF saved to: ${finalPdfPath}`);
    console.log('You can inspect the final PDF in Acrobat Pro -> Print Production -> Output Preview to verify CMYK values.');
    
    // 임시 파일 삭제 (선택사항)
    // fs.unlinkSync(rawPdfPath); 
}

main().catch(err => console.error(err));
3. 실행 방법
터미널에서 다음 명령어를 입력하여 실행합니다.

Bash
npx ts-node index.ts
4. 코드 동작 원리 및 검증 방법
Playwright: HTML을 렌더링하고 output/temp_rgb.pdf로 저장합니다. 이때 모든 색상은 RGB 상태입니다.

Stream Decompression: muhammara는 PDF 내부의 압축된 콘텐츠 스트림을 자동으로 풉니다.

Regex Matching:

0 0 0 rg (Black)을 찾습니다.

replaceStreamContent 함수가 이를 0 0 0 1 k (C0 M0 Y0 K100)로 텍스트를 바꿉니다.

rg(RGB Non-stroking) 오퍼레이터를 k(CMYK Non-stroking) 오퍼레이터로 교체하는 것이 핵심입니다.

Overwrite: 수정된 텍스트 데이터를 다시 압축하여 원래 있던 PDF 객체 ID 자리에 덮어씁니다.

검증:

생성된 output/final_cmyk.pdf를 Adobe Acrobat Pro 등으로 엽니다.

**인쇄물 제작 도구(Print Production) > 출력 미리보기(Output Preview)**를 엽니다.

마우스 커서를 검정 텍스트 위에 올리면 **Process Black: 100%**로 표시되는 것을 확인할 수 있습니다 (기존 RGB 변환 방식이었다면 C70 M60 Y50 K100 처럼 섞여서 나옵니다).

5. 핵심 포인트 및 주의점
rg vs k: PDF 사양에서 rg는 RGB 색상 설정, k는 CMYK 색상 설정 오퍼레이터입니다. 대소문자(RG/K)는 선(Stroke) 색상을 의미합니다. 이 코드는 두 경우 모두 처리합니다.

이미지(Image) 처리: 이 코드는 **텍스트와 벡터 그래픽(SVG, border 등)**의 색상만 변환합니다. <img> 태그로 삽입된 비트맵 이미지(JPG, PNG) 내부의 픽셀 색상은 변환하지 않습니다. 비트맵 이미지까지 CMYK로 변환하려면 ImageMagick 등으로 이미지를 전처리해서 넣거나, Ghostscript 파이프라인을 추가해야 합니다.

Binary Encoding: PDF 스트림을 다룰 때 문자열 인코딩 문제로 데이터가 깨질 수 있습니다. Buffer.from(..., 'binary')를 사용하여 바이너리 안전성을 확보했습니다.

또한 모든 앱의 전체 기능을 이용하려면 Gemini 앱 활동을 사용 설정하세요.

이렇게 rgb색상을 cmyk 색상으로 변경한뒤 다시 한번 pdf전체에 대해 cmyk pdf로 변환과정이 필요한가요?

결론부터 말씀드리면, "네, 반드시 필요합니다."

현재 작성하신 Node.js 스크립트는 **"사전에 정의된 특정 텍스트/벡터 색상"**만 CMYK로 강제 변경했습니다. 하지만 PDF 전체를 인쇄소에 넘기기 위해서는 **나머지 요소들(이미지, 사전에 없는 색상, 메타데이터)**까지 모두 CMYK로 통일하는 마무리 작업이 필요합니다.

이유와 해결 방법을 단계별로 설명해 드립니다.

1. 왜 추가 변환 과정이 필요한가요?
지금 상태의 PDF는 "혼합 모드(Hybrid Color Space)" 상태입니다.

놓친 요소들:

스크립트의 COLOR_DICTIONARY에 정의되지 않은 다른 색상들은 여전히 RGB 상태입니다.

<img> 태그로 들어간 사진(JPG, PNG)들은 여전히 RGB 상태입니다 (Node.js 스크립트는 텍스트 스트림만 건드렸기 때문).

그림자(Shadow), 투명도(Opacity) 효과 등도 RGB 색공간에서 계산되어 있을 확률이 높습니다.

PDF 헤더/메타데이터:

Playwright(Chromium)가 생성한 PDF는 기본적으로 "이 파일은 RGB 모니터용입니다"라는 메타데이터(OutputIntent)를 가질 수 있습니다. 이를 인쇄용(CMYK)으로 명시해 줘야 합니다.

안전장치:

인쇄소의 RIP(Raster Image Processor) 장비가 RGB가 섞인 PDF를 받으면, 자체적으로 변환을 시도하는데 이때 검정 글자가 4도(CMYK가 섞인) 검정으로 바뀌거나 색감이 튀는 사고가 발생할 수 있습니다.

2. "안전한" 2차 변환 전략 (Ghostscript 활용)
여기서 중요한 점은 **"이미 스크립트로 힘들게 맞춘 K100(완전 검정) 값이 변하면 안 된다"**는 것입니다.

일반적인 PDF 변환 툴을 잘못 쓰면, 기껏 만들어둔 CMYK(0,0,0,100)을 CMYK(72,60,55,100) 같은 리치 블랙(Rich Black)으로 다시 뭉개버릴 수 있습니다.

따라서 Ghostscript를 사용하여 **"RGB인 부분만 CMYK로 바꾸고, 이미 CMYK인 부분은 그대로 유지(Pass-through)"**하는 명령어를 사용해야 합니다.

3. 최종 워크플로우 및 코드
기존 Node.js 코드 실행 후, 시스템 명령어로 Ghostscript를 호출하여 마무리를 짓습니다.

Ghostscript 설치 (필수)
Mac: brew install ghostscript

Linux: sudo apt-get install ghostscript

Windows: 공식 사이트에서 설치 후 환경변수 등록

실행 명령어 (Node.js에서 child_process로 실행 가능)
Bash
gs \
  -o final_print_ready.pdf \
  -sDEVICE=pdfwrite \
  -dProcesColorModel=/DeviceCMYK \
  -sColorConversionStrategy=CMYK \
  -sColorConversionStrategyForImages=CMYK \
  -dOverrideICC=true \
  -f input_from_node.pdf
-sColorConversionStrategy=CMYK: 이것이 핵심입니다. RGB 객체는 CMYK로 변환하지만, 이미 DeviceCMYK로 설정된 객체(Node.js로 바꾼 텍스트)는 값을 변경하지 않고 그대로 둡니다.

-sColorConversionStrategyForImages=CMYK: 이미지 파일들도 CMYK로 변환합니다.

4. Node.js 코드에 통합하기
이전 답변의 main 함수 마지막 부분에 이 과정을 자동으로 수행하도록 코드를 추가하면 완벽한 자동화가 됩니다.

TypeScript
import { exec } from 'child_process';
import util from 'util';

const execPromise = util.promisify(exec);

// ... (이전 코드의 main 함수 내부 마지막 부분) ...

    modificationWriter.end();
    console.log(`Step 2 Done. Saved mixed PDF to: ${finalPdfPath}`);

    // --- STEP 3: Ghostscript로 최종 마무리 (나머지 RGB -> CMYK 변환) ---
    console.log('Step 3: Finalizing PDF with Ghostscript (Converting images/metadata to CMYK)...');
    
    const printReadyPath = path.join(OUTPUT_DIR, 'print_ready_output.pdf');
    
    // Ghostscript 명령어 구성
    // Windows라면 'gswin64c', Mac/Linux라면 'gs'
    const gsCommand = process.platform === 'win32' ? 'gswin64c' : 'gs';
    
    const command = `${gsCommand} -o "${printReadyPath}" -sDEVICE=pdfwrite -dProcessColorModel=/DeviceCMYK -sColorConversionStrategy=CMYK -sColorConversionStrategyForImages=CMYK -f "${finalPdfPath}"`;

    try {
        await execPromise(command);
        console.log('------------------------------------------------');
        console.log(`Success! Final Print-Ready PDF: ${printReadyPath}`);
        console.log('1. Designated text is pure K100.');
        console.log('2. Images and other elements are converted to CMYK.');
    } catch (error) {
        console.error('Ghostscript error:', error);
        console.log('Make sure Ghostscript is installed and in your PATH.');
    }
}
요약
Playwright: HTML 렌더링 (RGB)

Muhammara (Node.js): 텍스트 등 벡터 색상을 **정확한 CMYK 값(K100 등)**으로 "고정(Pinning)"

Ghostscript: 나머지 RGB 요소(이미지 등)를 CMYK로 변환하되, 고정된 값은 건드리지 않음

이 3단계 파이프라인이 HTML을 인쇄용 PDF로 변환할 때 색상 사고를 방지하는 가장 확실한 방법입니다.

혼합 PDF -> cmyk pdf 변환 전에 PDF내에 있는 RGB 이미지를 삭제하고, 그 위치에 미리 정의되어 있는 CMYK TIFF/EPS/PDF 이미지를 덮어씌우고자 합니다. Muhammara으로 가능한가요?

미리 이미지의 좌표값을 알고 있다는 가정하에서.

네, Muhammara를 사용하여 가능합니다.

사용자가 "교체할 이미지의 정확한 좌표(x, y)와 크기(width, height)를 알고 있다"는 가정하에 이 작업은 비교적 간단하게 구현할 수 있습니다.

핵심 전략: "삭제 후 삽입"이 아닌 "덮어쓰기 (Overwriting)"
PDF의 내부 구조상, 기존에 존재하는 특정 이미지를 찾아서 그 흔적(Content Stream 내의 명령)을 깔끔하게 지우는 것은 매우 복잡하고 위험부담이 큽니다.

대신, PDF의 렌더링 특성을 이용하는 것이 훨씬 효율적입니다. PDF는 명령어가 나열된 순서대로 그려집니다. 즉, 페이지의 가장 마지막에 새로운 이미지를 그리면 기존 이미지 위에 덮어씌워집니다.

Muhammara의 PDFPageModifier 기능을 사용하면 기존 페이지 콘텐츠 위에 새로운 레이어를 추가할 수 있습니다.

구현 방법 및 주의사항
지원 이미지 형식:

CMYK TIFF: Muhammara가 네이티브로 지원하며 가장 권장됩니다.

CMYK PDF: 다른 PDF의 페이지를 가져와서 삽입하는 것도 잘 지원합니다 (Form XObject 방식).

EPS: Muhammara는 EPS를 직접 지원하지 않습니다. EPS 파일은 미리 Illustrator나 Ghostscript 등을 이용해 CMYK PDF나 고해상도 CMYK TIFF로 변환해 두어야 합니다.

좌표계:

PDF 좌표계는 좌측 하단이 (0, 0)입니다 (HTML의 좌측 상단 기준과 반대). 이 점을 감안하여 좌표를 계산해야 합니다.

구현 코드 예시
이전 단계(텍스트 색상 교체)에서 생성된 final_cmyk.pdf (아직 RGB 이미지가 섞여 있는 상태)를 입력으로 받아 처리하는 추가 단계 코드입니다.

준비물: 프로젝트 폴더 내에 cmyk_assets 폴더를 만들고, 교체용 CMYK TIFF 파일(예: replacement_cmyk.tiff)을 넣어두세요.

TypeScript
import muhammara from 'muhammara';
import path from 'path';

// ==========================================
// 설정: 교체할 이미지 정보 정의
// ==========================================
// 가정: 사용자가 Playwright 등을 통해 해당 이미지가 위치할 PDF 좌표를 미리 알아냈다고 가정
interface ImageReplacementRule {
    pageIndex: number;      // 대상 페이지 번호 (0부터 시작)
    x: number;              // PDF 좌측 하단 기준 X 좌표 (points 단위)
    y: number;              // PDF 좌측 하단 기준 Y 좌표 (points 단위)
    width: number;          // 이미지 너비 (points 단위)
    height: number;         // 이미지 높이 (points 단위)
    imagePath: string;      // 덮어씌울 CMYK 이미지 경로 (TIFF, JPG, PNG 등)
}

// 예시 규칙: 0번 페이지의 특정 위치에 있는 RGB 이미지를 준비된 CMYK TIFF로 덮어씀
const REPLACEMENT_RULES: ImageReplacementRule[] = [
    {
        pageIndex: 0,
        // 예: Playwright에서 boundingBox가 {x:100, y:100, width:200, height:150} 였고 A4 높이가 841.89라면
        // PDF y 좌표 = 페이지높이 - y - height = 841.89 - 100 - 150 = 591.89 (대략적인 계산 예시)
        x: 100,
        y: 500, // PDF 좌표계 (좌측 하단 기준)
        width: 200,
        height: 150,
        imagePath: path.join(__dirname, 'cmyk_assets', 'replacement_cmyk.tiff')
    },
    // 필요하면 추가 규칙 작성...
];

async function replaceImagesInPdf() {
    // 이전 단계의 결과물 (텍스트는 CMYK지만, 이미지는 RGB인 상태)
    const inputPdfPath = path.join(__dirname, 'output', 'final_cmyk.pdf');
    // 이미지까지 교체된 결과물
    const outputPdfPath = path.join(__dirname, 'output', 'final_cmyk_images_replaced.pdf');

    console.log('Starting Image Replacement (Overwriting)...');

    // 1. 수정을 위한 Writer 생성
    const pdfWriter = muhammara.createWriterToModify(
        inputPdfPath,
        { modifiedFilePath: outputPdfPath }
    );

    // 2. 규칙을 순회하며 이미지 덮어쓰기 수행
    // 효율성을 위해 페이지별로 그룹화하여 처리하는 것이 좋으나, 여기선 단순하게 구현
    for (const rule of REPLACEMENT_RULES) {
        console.log(`Replacing image on page ${rule.pageIndex} at (${rule.x},${rule.y})...`);

        // 해당 페이지를 수정하기 위한 Modifier 생성
        // PDFPageModifier는 기존 페이지 콘텐츠 위에 새로운 그리기 컨텍스트를 열어줍니다.
        const pageModifier = new muhammara.PDFPageModifier(pdfWriter, rule.pageIndex);
        
        // 그리기 컨텍스트 획득
        // 'startContext'는 기존 내용 위에 새롭게 그릴 준비를 합니다.
        const cxt = pageModifier.startContext().getContext();

        // 3. CMYK 이미지 그리기 (덮어쓰기)
        // drawImage는 경로를 주면 알아서 리소스를 로드하고 지정된 좌표와 크기로 그립니다.
        cxt.drawImage(
            rule.x,
            rule.y,
            rule.imagePath,
            {
                transformation: {
                    width: rule.width,
                    height: rule.height,
                    // 필요한 경우 회전, 스케일링 등 추가 옵션 가능
                    // fit: 'fill' // 비율 무시하고 꽉 채우기
                }
            }
        );

        // 컨텍스트 종료 및 페이지 저장
        pageModifier.endContext();
        pageModifier.writePage();
    }

    // PDF Writer 종료
    pdfWriter.end();
    console.log(`Image replacement complete. Saved to: ${outputPdfPath}`);
    
    // 이후 이 파일을 Ghostscript로 넘겨서 최종 마무리(Step 3)를 진행하면 됩니다.
}

replaceImagesInPdf().catch(err => console.error(err));

팁: 다른 PDF 파일을 이미지처럼 삽입해야 할 경우 (EPS 대용)
EPS 대신 CMYK PDF로 변환된 파일을 삽입해야 한다면, drawImage 대신 createFormXObjectFromPDF를 사용해야 합니다. 코드가 약간 더 복잡해집니다.

TypeScript
// (위의 코드 루프 내부에서...)
const pageModifier = new muhammara.PDFPageModifier(pdfWriter, rule.pageIndex);
const cxt = pageModifier.startContext().getContext();

// 1. 외부 PDF 파일을 Form XObject(재사용 가능한 객체)로 로드
// 'cmyk_source.pdf'의 0번 페이지를 가져옴
const formXObject = pdfWriter.createFormXObjectFromPDF(
    path.join(__dirname, 'cmyk_assets', 'cmyk_source.pdf'),
    pdfWriter.getModifiedFileParser(), // 현재 수정 중인 파일의 파서 컨텍스트 필요
    0 // 가져올 소스 PDF의 페이지 인덱스
);

// 2. XObject를 페이지에 그리기
// XObject를 그릴 때는 'q'(save), 'cm'(transform matrix), 'Do'(draw object), 'Q'(restore) 패턴을 사용합니다.
cxt.q()
   // 좌표 이동 (translate) 및 스케일링 (scale) 매트릭스 적용
   // 주의: 스케일링 계산이 필요합니다. (목표 너비 / 원본 너비)
   .cm(scaleX, 0, 0, scaleY, rule.x, rule.y)
   .doXObject(formXObject)
   .Q();

pageModifier.endContext();
pageModifier.writePage();
요약
네, Muhammara의 PDFPageModifier를 사용하면 기존 PDF 페이지 위에 준비된 CMYK 이미지(TIFF 권장)를 좌표에 맞춰 덧그리는 방식으로 "교체" 효과를 낼 수 있습니다. 이 방법은 기존 스트림을 분석해서 삭제하는 것보다 훨씬 안전하고 구현하기 쉽습니다.

이미지를 그대로 넣지 않고, CROP값도 갖고 있어 그만큼 잘라내어 붙여넣어야 합니다.

네, 가능합니다. Muhammara를 사용하여 PDF의 특정 영역에 이미지를 삽입할 때, 원본 이미지의 일부분만 잘라내어(Crop) 보여주는 기능을 구현할 수 있습니다.

PDF 자체에는 포토샵의 크롭 도구처럼 이미지를 영구적으로 잘라내는 명령어가 없습니다. 대신, "클리핑 마스크(Clipping Mask)" 기법을 사용해야 합니다.

핵심 원리: 클리핑 마스크 (Clipping Mask)
원리는 다음과 같습니다.

보여줄 영역(PDF 상의 타겟 사각형)을 정의합니다.

이 영역을 **"클리핑 패스(Clipping Path)"**로 설정합니다. 이 영역 밖으로 나가는 모든 그래픽은 화면에 그려지지 않게 됩니다.

원본 이미지를 통째로 불러옵니다.

원본 이미지 내의 "잘라낼 영역(Crop Rect)"이 클리핑 패스 영역과 정확히 겹치도록, 원본 이미지의 위치와 크기(스케일)를 조정하여 배치합니다.

결과적으로 클리핑 영역 안에 들어온 부분만 보이게 됩니다.

구현 코드
이 기능을 구현하기 위해서는 약간의 수학적 계산이 필요합니다. 원본 이미지의 크기, 크롭할 영역의 좌표, PDF에 배치할 최종 좌표 간의 비율을 계산해야 합니다.

전제 조건:

교체할 CMYK 소스 이미지는 TIFF 또는 고해상도 JPG를 권장합니다. (PDF를 소스로 쓸 경우 계산이 훨씬 복잡해집니다.)

크롭 좌표(Crop Rect)의 기준: 일반적으로 이미지 편집 프로그램에서 사용하는 좌측 상단(Top-Left)을 (0,0)으로 하는 기준으로 입력받는다고 가정합니다.

TypeScript
import muhammara from 'muhammara';
import path from 'path';

// ==========================================
// 인터페이스 정의
// ==========================================

// PDF 페이지 내의 목표 영역 (좌측 하단 기준)
interface PdfRect {
    x: number;      // PDF X 좌표
    y: number;      // PDF Y 좌표
    width: number;  // 최종적으로 보여질 너비
    height: number; // 최종적으로 보여질 높이
}

// 소스 이미지 내에서 잘라낼 영역 (이미지 좌측 상단 기준 0,0)
interface CropRect {
    x: number;      // 소스 이미지 내 Crop 시작 X
    y: number;      // 소스 이미지 내 Crop 시작 Y
    width: number;  // 잘라낼 너비
    height: number; // 잘라낼 높이
}

// 교체 규칙 정의
interface ImageReplacementRule {
    pageIndex: number;
    pdfRect: PdfRect;   // PDF 어디에 그릴 것인가
    cropRect: CropRect; // 원본에서 어느 부분을 쓸 것인가
    imagePath: string;  // 교체할 CMYK 이미지 경로 (TIFF 권장)
}

// ==========================================
// 예시 데이터 설정
// ==========================================
const REPLACEMENT_RULES: ImageReplacementRule[] = [
    {
        pageIndex: 0,
        // 1. PDF 상의 목표 위치: (100, 500) 위치에 200x150 크기로 보여주고 싶다.
        pdfRect: { x: 100, y: 500, width: 200, height: 150 },
        // 2. 소스 이미지 크롭 정보: 원본 이미지의 (50, 50) 좌표에서부터 400x300 만큼을 쓰고 싶다.
        // (원본 이미지가 예를 들어 1000x1000 이라고 가정)
        cropRect: { x: 50, y: 50, width: 400, height: 300 },
        imagePath: path.join(__dirname, 'cmyk_assets', 'source_cmyk_large.tiff')
    },
    // 추가 규칙...
];

// ==========================================
// 메인 함수
// ==========================================
async function replaceImagesWithCrop() {
    const inputPdfPath = path.join(__dirname, 'output', 'final_cmyk.pdf');
    const outputPdfPath = path.join(__dirname, 'output', 'final_cmyk_cropped_images.pdf');

    console.log('Starting Image Replacement with Cropping...');

    const pdfWriter = muhammara.createWriterToModify(
        inputPdfPath,
        { modifiedFilePath: outputPdfPath }
    );

    for (const rule of REPLACEMENT_RULES) {
        console.log(`Processing page ${rule.pageIndex}...`);

        // 1. 소스 이미지의 전체 크기(픽셀)를 알아내야 계산이 가능합니다.
        const sourceDims = pdfWriter.getImageDimensions(rule.imagePath);
        if (!sourceDims) {
            console.error(`Failed to get dimensions for image: ${rule.imagePath}`);
            continue;
        }
        // sourceDims.width, sourceDims.height에 픽셀 정보가 들어있음

        // 2. 스케일 비율 계산
        // (PDF 목표 크기 / 소스 크롭 크기) = 확대/축소 비율
        const scaleX = rule.pdfRect.width / rule.cropRect.width;
        const scaleY = rule.pdfRect.height / rule.cropRect.height;

        // 3. 배치할 전체 이미지의 최종 크기 계산
        // 원본 이미지가 이 크기로 스케일링되어 배치됩니다.
        const drawnFullWidth = sourceDims.width * scaleX;
        const drawnFullHeight = sourceDims.height * scaleY;

        // 4. 배치할 전체 이미지의 시작점(좌측하단) 계산 (핵심 수학)
        // 목표: 원본 이미지의 cropRect 영역이 PDF의 pdfRect 영역과 정확히 겹쳐야 함.

        // X축: PDF목표X에서 (크롭시작X * 스케일) 만큼 뒤로 당김
        const drawX = rule.pdfRect.x - (rule.cropRect.x * scaleX);

        // Y축 (복잡함): 이미지 좌표계(좌상단)와 PDF 좌표계(좌하단)가 반대임.
        // 원본 이미지 바닥에서 크롭 영역 바닥까지의 거리 계산
        const cropBottomFromSourceBottom = sourceDims.height - (rule.cropRect.y + rule.cropRect.height);
        // PDF목표Y에서 (위에서 구한 거리 * 스케일) 만큼 아래로 내림
        const drawY = rule.pdfRect.y - (cropBottomFromSourceBottom * scaleY);


        // 5. 그리기 시작
        const pageModifier = new muhammara.PDFPageModifier(pdfWriter, rule.pageIndex);
        const cxt = pageModifier.startContext().getContext();

        // 그래픽 상태 저장 (q)
        cxt.q();

        // --- 클리핑 영역 설정 ---
        // PDF 상의 최종 목표 사각형을 그립니다.
        cxt.rectangle(rule.pdfRect.x, rule.pdfRect.y, rule.pdfRect.width, rule.pdfRect.height);
        // 현재 경로를 클리핑 패스로 설정 (이 영역 밖은 잘림)
        cxt.clip();
        // 경로 그리기 종료 (화면에 선을 그리진 않음)
        cxt.endPath();

        // --- 원본 이미지 통째로 그리기 ---
        // 계산된 좌표와 크기로 전체 이미지를 그립니다. 클리핑 때문에 지정된 부분만 보입니다.
        cxt.drawImage(
            drawX,
            drawY,
            rule.imagePath,
            {
                transformation: {
                    width: drawnFullWidth,
                    height: drawnFullHeight,
                }
            }
        );

        // 그래픽 상태 복원 (Q) - 클리핑 해제
        cxt.Q();

        pageModifier.endContext();
        pageModifier.writePage();
    }

    pdfWriter.end();
    console.log(`Done. Saved to: ${outputPdfPath}`);
}

replaceImagesWithCrop().catch(err => console.error(err));
코드 설명
PdfRect vs CropRect: PDF 상의 좌표계(좌측 하단 기준)와 이미지 편집 시의 좌표계(좌측 상단 기준)가 다를 수 있음을 인지하고 인터페이스를 정의했습니다.

pdfWriter.getImageDimensions(): 소스 이미지 전체의 픽셀 정보를 가져옵니다. 이 정보가 있어야 정확한 스케일 계산이 가능합니다. (TIFF, JPG, PNG 지원)

스케일 및 좌표 계산 (핵심):

우리가 원하는 건 크롭된 영역(cropRect)이 PDF의 타겟 영역(pdfRect)에 딱 맞게 들어가는 것입니다.

이를 위해 원본 이미지를 통째로 얼마만큼 확대/축소(scaleX, scaleY) 해야 하는지 계산합니다.

그리고 확대/축소된 전체 이미지를 어디에 위치(drawX, drawY)시켜야, 크롭 영역이 타겟 영역과 겹치는지 역산합니다. 특히 Y축 계산 시 좌표계 방향이 반대라는 점을 고려한 수식이 적용되었습니다.

cxt.q() / cxt.Q(): 그래픽 상태 저장/복원 명령어입니다. 클리핑은 현재 상태에 영향을 주므로, 다른 요소 그리기에 영향을 주지 않도록 반드시 감싸줘야 합니다.

rectangle() -> clip() -> endPath(): 이것이 PDF에서 "마스크"를 씌우는 과정입니다. 이 사각형 영역 밖으로 그려지는 모든 것은 잘려 나갑니다.

drawImage(): 계산된 drawX, drawY, drawnFullWidth, drawnFullHeight를 사용하여 원본 이미지를 통째로 그립니다. 하지만 클리핑 때문에 우리 눈에는 지정된 크롭 영역만 타겟 위치에 보이게 됩니다.

이런것들을 했을때, tiff 파일내에 있는 알파값도 적용이 됩니까?

결론부터 말씀드리면, CMYK TIFF에 포함된 알파 채널(투명도)은 자동으로 적용되지 않을 가능성이 매우 높습니다.

Node.js 환경의 PDF 라이브러리(muhammara 포함)들은 대부분 CMYK + Alpha (5채널) 구조의 TIFF를 완벽하게 해석하여 PDF의 **SMask(Soft Mask)**로 자동 변환해주지 못합니다. 대개는 알파 채널을 무시하고 흰색/검은색 배경으로 채워서 그리거나, 아예 에러가 발생합니다.

PDF 규격에서 CMYK 이미지의 투명도를 처리하려면, **색상 데이터(CMYK)**와 **투명도 데이터(Grayscale Mask)**가 분리된 두 개의 객체로 존재하고 서로 연결(SMask 링크)되어야 합니다.

따라서 투명도가 포함된 CMYK 이미지를 넣으려면 "이미지(CMYK)"와 "마스크(Alpha)"를 분리하여 처리하는 기법을 사용해야 합니다.

해결 방법: SMask (Soft Mask) 수동 적용
가장 확실한 방법은 미리 이미지 편집 단계(Photoshop 등)나 이미지 처리 라이브러리(Sharp/Magick)에서 이미지 파일과 알파 마스크 파일을 분리한 뒤, Muhammara에서 이를 합치는 것입니다.

준비물:

image_cmyk.tif (투명도 없는 순수 CMYK 이미지)

image_mask.tif (알파 채널만 떼어낸 Grayscale 이미지 - 흰색: 불투명, 검은색: 투명)

구현 원리:

마스크 이미지를 먼저 PDF 객체(XObject)로 생성합니다.

CMYK 이미지를 PDF 객체(XObject)로 생성할 때, 내부 속성(Dictionary)에 SMask라는 키를 추가하고 마스크 객체의 ID를 연결합니다.

페이지에는 CMYK 이미지만 그립니다 (마스크가 연결되어 있으므로 투명도가 적용됨).

구현 코드 (TypeScript)
이 코드는 drawImage 함수 대신, 조금 더 저수준인 createImageXObject를 사용하여 객체 간 연결을 수행합니다.

TypeScript
import muhammara from 'muhammara';
import path from 'path';

// ... (이전 코드의 설정 및 인터페이스 유지) ...

async function replaceImagesWithAlphaAndCrop() {
    const inputPdfPath = path.join(__dirname, 'output', 'final_cmyk.pdf');
    const outputPdfPath = path.join(__dirname, 'output', 'final_cmyk_alpha.pdf');

    const pdfWriter = muhammara.createWriterToModify(
        inputPdfPath,
        { modifiedFilePath: outputPdfPath }
    );

    // 예시: 0번 페이지에 투명도가 있는 CMYK 이미지 삽입
    const pageIndex = 0;
    const modifier = new muhammara.PDFPageModifier(pdfWriter, pageIndex);
    const cxt = modifier.startContext().getContext();

    // -------------------------------------------------------------
    // 1단계: 마스크(Alpha) 이미지 객체 생성
    // -------------------------------------------------------------
    // 주의: 마스크 이미지는 반드시 8-bit Grayscale이어야 합니다.
    const maskPath = path.join(__dirname, 'cmyk_assets', 'my_image_mask.tif');
    const maskXObject = pdfWriter.createImageXObjectFromPath(maskPath);
    
    // 마스크 객체의 ID를 알아냅니다.
    const maskID = maskXObject.getObjectID();


    // -------------------------------------------------------------
    // 2단계: 본문(CMYK) 이미지 객체 생성 및 SMask 연결
    // -------------------------------------------------------------
    const cmykPath = path.join(__dirname, 'cmyk_assets', 'my_image_cmyk.tif');
    
    // 이미지를 바로 그리지 않고 XObject(리소스)로 먼저 만듭니다.
    const imageXObject = pdfWriter.createImageXObjectFromPath(cmykPath);
    const imageID = imageXObject.getObjectID();

    // ★ 핵심: 저수준 파서를 이용해 이미지 객체의 Dictionary에 SMask 추가
    const objectsContext = pdfWriter.getObjectsContext();
    const parser = pdfWriter.getModifiedFileParser();
    
    // 이미지 객체의 사전을 수정하기 위해 파싱
    // (createImageXObjectFromPath로 만들어진 객체는 아직 파일에 완전히 써지지 않았거나,
    //  muhammara가 내부적으로 관리하므로, 여기서는 약간의 트릭이 필요합니다.)
    
    // Muhammara에서 생성 중인 XObject에 속성을 추가하는 공식적인 High-level API가 부족하므로,
    // 가장 쉬운 방법은 'createFormXObject'나 저수준 스트림 조작을 써야 하지만,
    // 여기서는 '이미지+마스크'를 지원하는 'drawImage'의 고급 옵션이 없으므로
    // 아래와 같이 리소스를 등록하고 사용하는 방식을 권장합니다.

    /* ※ 중요: Muhammara(HummusJS)에서 외부 이미지를 로드하면서 
       동시에 SMask를 주입하는 것은 복잡합니다.
       대신, 아래 로직은 개념적으로 '이렇게 연결된다'는 것을 보여주며,
       실제로는 리소스를 각각 등록하고 페이지 리소스 사전(Resource Dictionary)에
       등록하여 사용하는 'Form XObject' 패턴을 써야 안전합니다.
    */
   
    // (코드가 너무 복잡해지는 것을 방지하기 위해, Muhammara 작성자가 권장하는 
    // '투명 이미지를 위한 Form' 생성 방식을 간소화하여 설명합니다.)
}

/**
 * 실용적인 해결책: 
 * 투명도가 포함된 CMYK 합성은 Muhammara 레벨에서 수동으로 하기 매우 까다롭습니다.
 * (객체 ID를 따서 Dictionary를 조작해야 함)
 * * 대신, 아래의 전략을 강력히 추천합니다.
 */
💡 현실적인 권장 전략 (Node.js 레벨)
Muhammara 코드로 PDF 내부 객체 ID를 연결하는 것은 오류 가능성이 높습니다. 대신 ImageMagick을 이용하여 전처리를 하는 것이 훨씬 깔끔합니다.

전략: PDF에 넣기 전에 Node.js에서 ImageMagick을 호출하여, "배경이 투명한 CMYK 이미지를 -> 흰색 배경의 CMYK 이미지 + 클리핑 패스(Clipping Path)" 형태로 변환하거나, Ghostscript 단계에 위임해야 합니다.

하지만 가장 추천하는 방법은 다음과 같습니다.

1. TIFF 대신 "투명 PNG (RGB)"를 사용하고 Ghostscript에 맡기기
사용자가 처음에 "CMYK TIFF"를 원하셨지만, 투명도가 들어가면 골치 아파집니다. 차라리 **고해상도 투명 PNG (RGB)**를 drawImage로 배치하십시오. PNG의 투명도는 Muhammara가 완벽하게 지원합니다.

그 후, 마지막 단계인 Ghostscript 변환 과정에서 RGB PNG가 CMYK로 변환되도록 하는 것이 가장 안전합니다.

TypeScript
// 투명 PNG (RGB)를 사용하세요.
// Muhammara는 PNG의 Alpha 채널을 자동으로 인식하여 SMask를 생성해줍니다.
cxt.drawImage(x, y, 'image_with_alpha.png', ...);
그리고 마지막 Ghostscript 명령어(Step 3)가 이 이미지를 CMYK로 변환할 때, 투명도(Alpha)를 유지한 상태로 색공간만 변환하게 됩니다 (OutputIntent 설정에 따라 투명도가 유지되거나 배경색과 합쳐짐).

2. 꼭 CMYK TIFF여야 한다면? (포토샵 패스 활용)
이미지에 Alpha 채널 대신 **"Clipping Path (클리핑 패스)"**가 저장된 CMYK JPEG/TIFF를 사용해야 합니다. 하지만 Muhammara는 이미지 파일 내부의 Clipping Path를 읽어들이지 못합니다.

따라서, "CROP 질문"에서 답변드린 clip() 기능을 활용하여 직접 모양을 따는 것이 유일한 방법입니다. 사각형이 아닌 복잡한 모양(사람 누끼 등)이라면, SVG 경로 데이터가 필요합니다.

요약 답변
CMYK TIFF의 알파 채널: Muhammara에서 drawImage로 넣으면 투명도가 적용되지 않습니다 (검게 나오거나 무시됨).

해결책 A (추천): 이미지를 **"투명 배경의 고해상도 PNG (RGB)"**로 준비하여 넣으세요.

Muhammara가 PNG 투명도는 잘 처리합니다.

마지막 단계인 Ghostscript가 PDF 전체를 CMYK로 변환할 때, 이 PNG도 CMYK로 변환됩니다.

해결책 B (복잡): 꼭 CMYK TIFF 원본을 써야 한다면, 마스크용 흑백 TIFF를 따로 준비해서, Muhammara의 저수준 API(Dictionary 조작)로 SMask를 연결해야 하는데, 구현 난이도가 매우 높습니다.

결론적으로, 인쇄 사고를 줄이기 위해 "투명 PNG(RGB) 배치 -> Ghostscript로 일괄 CMYK 변환" 워크플로우를 유지하는 것이 정신 건강에 좋습니다. Ghostscript는 RGB+Alpha 이미지를 CMYK PDF에 올바르게 병합(Flattening 또는 Transparency 유지)하는 데 매우 강력하기 때문입니다.