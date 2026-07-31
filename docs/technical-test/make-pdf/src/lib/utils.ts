import fs from "fs";

// 파일이 존재하고 비어있지 않은지 확인
export const isFileValid = (filePath: string) => {
  try {
    const stats = fs.statSync(filePath);
    // ImageMagick 실패 시 0바이트 파일이 생길 수 있으므로 크기 체크 필수
    return stats.size > 0;
  } catch {
    return false;
  }
}

// 에러 없이 조용히 파일 삭제 (Clean-up용)
export const quietUnlink = (filePath: string) => {
  try {
    fs.unlinkSync(filePath);
  } catch (e) { /* 파일이 없으면 무시 */ }
}