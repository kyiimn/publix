import path from 'path';
import fs from 'fs';
import { imageToMaskedPng } from './lib/image-to-masked-png';

// 메인 실행 함수
async function main() {
  // 커맨드 라인 인자 받기 (node script.js <filename>)
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.error('❌ Error: 파일 경로를 입력해주세요.');
    console.log('사용법: ts-node src/convert-cli.ts <이미지파일경로>');
    process.exit(1);
  }

  const inputPath = args[0];

  // 파일 존재 여부 확인
  if (!fs.existsSync(inputPath)) {
    console.error(`❌ Error: 파일을 찾을 수 없습니다 -> ${inputPath}`);
    process.exit(1);
  }

  try {
    // 1. 경로 파싱 및 출력 파일명 생성
    // 예: /data/image.tif -> /data/image.png
    const dir = path.dirname(inputPath);
    const name = path.parse(inputPath).name; // 확장자 제외한 이름
    const outputPath = path.join(dir, `${name}.png`);

    console.log(`[Processing] ${inputPath}`);
    console.log(`[Target]     ${outputPath}`);

    // 2. 변환 함수 호출 (출력 경로 지정)
    const result = await imageToMaskedPng(inputPath, outputPath);

    console.log(`✅ 변환 완료: ${result}`);

  } catch (error) {
    console.error('❌ 변환 실패:', error);
    process.exit(1);
  }
}

// 스크립트 실행
main();