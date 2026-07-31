import fs from "fs";
import { BoxData, DocumentData, ImageData, LayoutDocumentElement } from "layout-element";
import { chromium } from "playwright";
import { processConvertPDF, processConvertColor, processPost } from "./process";
import { testData } from "./testdata";
import { sleep } from "./lib";

const inlineImage = (testData: DocumentData) => {
  const _proc = (child: BoxData) => {
    for (let i = 0; i < (child.children?.length || 0); i++) {
      if (child.children[i].type === 'box') {
        child.children[i] = _proc(child.children[i] as BoxData);
      } else if (child.children[i].type === 'image') {
        let imagePath: string | null = null;
        switch ((child.children[i] as ImageData).url) {
          case 'test/g10506uf.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/technical-test/ui/public/test/g10506uf.png'; break;
          case 'test/g1051501.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/technical-test/ui/public/test/g1051501.png'; break;
          case 'test/k11099q7.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/technical-test/ui/public/test/k11099q7.png'; break;
          case 'test/c10301jk.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/technical-test/ui/public/test/c10301jk.png'; break;
          case 'test/c10522y2.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/technical-test/ui/public/test/c10522y2.png'; break;
          case 'test/g10525mv.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/technical-test/ui/public/test/g10525mv.png'; break;
          default: break;
        }
        if (!imagePath) continue;

        const base64Data = fs.readFileSync(imagePath).toString('base64');
        (child.children[i] as ImageData).base64Data = base64Data;
      }
    }
    return child;
  }
  for (let i = 0; i < (testData.children?.length || 0); i++) {
    testData.children[i] = _proc(testData.children[i]);
  }
  return testData;
}

(async () => {
  const browser = await chromium.launch({
    headless: true
  });
  const context = await browser.newContext({ deviceScaleFactor: 4 });
  const page = await context.newPage();
  await page.emulateMedia({ media: 'print' });
  await page.setContent(`<html><head><title>테스트</title><style id="color-manager"></style></head><body><x-layout-document></x-layout-document></body></html>`);

  const globalCSS = `@media print { @page { size: ${323}mm ${470}mm; margin: 0;} body { margin: 0; padding: 0; } }`;
  await page.addStyleTag({ content: globalCSS });

  const fonts: any[] = [];
  [
    { "family": "Pretendard", "weight": 400, "style": "normal", "ttfFilename": "PretendardVariable.ttf" },
    { "family": "Myoungjo", "weight": 400, "style": "normal", "ttfFilename": "KMIBMyoungjo.ttf" }
  ].forEach(font => {
    const base64Data = fs.readFileSync(`/home/kyiimn/Projects/kmib/paper-gen/technical-test/ui/public/fonts/${font.ttfFilename}`).toString('base64');
    fonts.push({
      family: font.family,
      weight: font.weight,
      style: font.style as any,
      base64Data
    });
  });

  await page.addScriptTag({
    content: fs.readFileSync(`/home/kyiimn/Projects/kmib/paper-gen/layout-element/dist/layout-element.umd.js`).toString()
  });
  await page.waitForLoadState();
  await page.evaluateHandle(() => document.fonts.ready);

  const LayoutElement: any = {};
  await page.evaluate((fonts) => {
    const c = LayoutElement.ColorManager.getInstance();
    const f = LayoutElement.FontManager.getInstance();

    c.colorSet = {
      "black": { "c": 0, "m": 0, "y": 0, "k": 1.0 },
      "white": { "c": 0, "m": 0, "y": 0, "k": 0 }
    };

    f.fonts = fonts;
  }, fonts);
  await page.evaluateHandle(() => document.fonts.ready);

  const [postData, ppm, colorDict] = await page.evaluate(async (testData) => {
    const doc = document.querySelector<LayoutDocumentElement>('x-layout-document');
    if (!doc) return;

    doc.data = testData;

    doc.renderLayout();
    await doc.renderImage();
    doc.renderText();

    const colorDict = doc.colorManager.colorMap;
    return [
      doc.printPostData,
      doc.model.ppm,
      colorDict,
    ] as const;
  }, inlineImage(testData));

  await page.evaluateHandle(() => document.fonts.ready);

  console.log(ppm);
  await page.pdf({
    path: 'aaa.pdf',
    scale: 1,
    printBackground: true,
    preferCSSPageSize: true,
    width: '323mm',
    height: '470mm',
    margin: { top: 0, right: 0, bottom: 0, left: 0 }
  });
  await browser.close();

  await processConvertColor("aaa.pdf", "bbb.pdf", colorDict);
  await processConvertPDF("bbb.pdf", "ccc.pdf");
  await processPost('ccc.pdf', 'ddd.pdf', postData);

  //fs.unlinkSync('aaa.pdf');
  //fs.unlinkSync('bbb.pdf');
  //console.log(JSON.stringify(postData, undefined, '   '));

})();