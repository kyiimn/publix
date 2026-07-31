import { exec } from 'child_process';
import { promisify } from 'util';
import { randomUUID } from 'crypto';
import { extractAlphaMaskToSvg, extractClippingPathToSvg } from './extract-svg';
import { isFileValid, quietUnlink } from './utils';

const execAsync = promisify(exec);

export const imageToMaskedPng = async (inputPath: string, targetPath?: string): Promise<string> => {
  const outputPngPath = targetPath
    ? targetPath
    : `masked_${randomUUID()}.png`;

  let svgPathFile: string | null = null;

  try {
    svgPathFile = await extractClippingPathToSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractAlphaMaskToSvg(inputPath);
    }

    let magickCmd: string;

    if (svgPathFile) {
      // [수정됨] 소괄호 앞에 이중 백슬래시(\\)를 사용해야 합니다.
      magickCmd = [
        `magick`,
        `"${inputPath}[0]"`,
        `\\( "${svgPathFile}" -negate \\)`, // <--- 여기를 수정했습니다 (백슬래시 2개)
        `-alpha off`,
        `-compose CopyOpacity`,
        `-composite`,
        `-define png:compression-filter=5`,
        `-define png:compression-level=9`,
        `-define png:compression-strategy=1`,
        `"${outputPngPath}"`
      ].join(' ');
    } else {
      magickCmd = `magick "${inputPath}[0]" "${outputPngPath}"`;
    }

    // 명령어 확인용 로그 (필요시 주석 해제)
    // console.log('Command:', magickCmd);

    await execAsync(magickCmd);

    if (!isFileValid(outputPngPath)) {
      throw new Error('PNG generation failed.');
    }

    return outputPngPath;

  } catch (error) {
    if (!targetPath) quietUnlink(outputPngPath);
    throw error;
  } finally {
    if (svgPathFile) quietUnlink(svgPathFile);
  }
};