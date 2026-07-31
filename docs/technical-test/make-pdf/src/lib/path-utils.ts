import { parseSVG, makeAbsolute, Command } from 'svg-path-parser';
import {
  moveTo,
  lineTo,
  closePath,
  PDFOperator,
  PDFNumber
} from 'pdf-lib';

/**
 * SVG Path를 파싱하여 PDF Operator로 변환합니다.
 * 변환 함수(transX, transY)를 통해 좌표계 차이(Flip)와 오프셋(Offset)을 즉시 적용합니다.
 */
export function transformSvgPathToPdfOps(
  d: string,
  transX: (x: number) => number,
  transY: (y: number) => number
): PDFOperator[] {
  // [안전장치] 공백 제거 및 유효성 검사
  const cleanD = d.replace(/[\n\r]+/g, ' ').trim();

  // Path 데이터는 반드시 M 또는 m으로 시작해야 합니다.
  if (!cleanD || !/^[Mm]/.test(cleanD)) {
    console.warn(`[Warning] Invalid SVG Path detected. Starts with: "${cleanD.substring(0, 10)}..."`);
    return []; // 빈 배열 반환하여 에러 방지 (클리핑 무시됨)
  }

  try {
    const commands = makeAbsolute(parseSVG(cleanD));
    const operators: PDFOperator[] = [];

    let curX = 0;
    let curY = 0;

    commands.forEach((cmd: Command) => {
      switch (cmd.code) {
        case 'M': // MoveTo
          operators.push(moveTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x; curY = cmd.y;
          break;

        case 'L': // LineTo
          operators.push(lineTo(transX(cmd.x), transY(cmd.y)));
          curX = cmd.x; curY = cmd.y;
          break;

        case 'C': // Cubic Bezier
          // 'c' 문자열 직접 사용 (버전 호환성 확보)
          operators.push(
            PDFOperator.of('c' as any, [
              PDFNumber.of(transX(cmd.x1)), PDFNumber.of(transY(cmd.y1)),
              PDFNumber.of(transX(cmd.x2)), PDFNumber.of(transY(cmd.y2)),
              PDFNumber.of(transX(cmd.x)), PDFNumber.of(transY(cmd.y)),
            ])
          );
          curX = cmd.x; curY = cmd.y;
          break;

        case 'Q': // Quadratic -> Cubic 변환
          const cp1x = curX + (2 / 3) * (cmd.x1 - curX);
          const cp1y = curY + (2 / 3) * (cmd.y1 - curY);
          const cp2x = cmd.x + (2 / 3) * (cmd.x1 - cmd.x);
          const cp2y = cmd.y + (2 / 3) * (cmd.y1 - cmd.y);

          operators.push(
            PDFOperator.of('c' as any, [
              PDFNumber.of(transX(cp1x)), PDFNumber.of(transY(cp1y)),
              PDFNumber.of(transX(cp2x)), PDFNumber.of(transY(cp2y)),
              PDFNumber.of(transX(cmd.x)), PDFNumber.of(transY(cmd.y)),
            ])
          );
          curX = cmd.x; curY = cmd.y;
          break;

        case 'Z': // ClosePath
          operators.push(closePath());
          break;
      }
    });

    return operators;

  } catch (error) {
    console.error(`[Error] Failed to parse SVG path: "${cleanD.substring(0, 50)}..."`, error);
    // 파싱 실패 시 에러를 던지지 않고 무시하거나, 필요시 throw error;
    return [];
  }
}