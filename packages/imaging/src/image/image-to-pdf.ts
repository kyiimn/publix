import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';

const execAsync = promisify(exec);

/**
 * 이미지 파일(EPS/PDF/TIFF/JPG 등)을 단일 페이지 PDF로 변환한다.
 *
 * - EPS/PDF: Ghostscript(`gs`)로 변환 (`-dEPSCrop`, prepress 설정)
 * - 기타(TIFF/JPG/PNG): ImageMagick `magick`으로 변환 (CMYK, ZIP 압축)
 *
 * @param inputPath - 원본 이미지 파일 절대 경로
 * @param outputPath - 변환된 PDF 파일 경로
 * @param originalDpi - ImageMagick 래스터화 시 사용할 DPI
 * @returns {void}
 * @throws {Error} Ghostscript 또는 ImageMagick 실행 실패 시
 *
 * @example
 * ```ts
 * await convertImageToPdf('/data/photo.eps', '/tmp/output.pdf', 300);
 * ```
 */
export async function convertImageToPdf(
  inputPath: string,
  outputPath: string,
  originalDpi: number,
): Promise<void> {
  const ext = path.extname(inputPath).toLowerCase();

  if (ext === '.eps' || ext === '.pdf') {
    const gsCmd = [
      `gs`,
      `-dEPSCrop`,
      `-sDEVICE=pdfwrite`,
      `-dNOPAUSE -dBATCH`,
      `-dPDFSETTINGS=/prepress`,
      `-dDownsampleColorImages=false`,
      `-dDownsampleGrayImages=false`,
      `-dDownsampleMonoImages=false`,
      `-dAutoFilterColorImages=false`,
      `-dAutoFilterGrayImages=false`,
      `-dColorImageFilter=/FlateEncode`,
      `-dGrayImageFilter=/FlateEncode`,
      `-sOutputFile="${outputPath}"`,
      `"${inputPath}"`,
    ].join(' ');

    await execAsync(gsCmd);
  } else {
    const magickCmd = [
      `magick`,
      `-density ${originalDpi}`,
      `"${inputPath}[0]"`,
      `-colorspace CMYK`,
      `-compress zip`,
      `-define pdf:use-trimbox=true`,
      `"${outputPath}"`,
    ].join(' ');

    await execAsync(magickCmd);
  }
}