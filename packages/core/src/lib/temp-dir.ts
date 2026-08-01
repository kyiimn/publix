/**
 * 환경 변수 `PAPER_GEN_TEMP_DIR`로 지정된 임시 디렉터리 경로를 반환한다.
 * 지정되지 않은 경우 시스템 임시 디렉터리(`os.tmpdir()`)를 사용한다.
 *
 * Node.js built-in 모듈(`node:os`, `node:path`)은 최상위 정적 import 시
 * Vite가 브라우저 번들에서 externalize 하더라도 접근 시 런타임 오류를
 * 발생시킨다. 이 함수는 서버 전용이므로 Node built-in을 동적 import로
 * 지연 로드하여 브라우저 번들에서 평가되지 않도록 한다.
 *
 * @returns 임시 디렉터리 절대 경로
 *
 * @throws {Error} Node.js 환경이 아닌 경우 (브라우저 등) 동적 import 실패
 *
 * @example
 * ```ts
 * // PAPER_GEN_TEMP_DIR=/tmp/paper-gen 인 경우
 * const tmp = await getTempDir(); // → '/tmp/paper-gen'
 *
 * // 미지정인 경우
 * const tmp = await getTempDir(); // → '/tmp' (Linux) 또는 '/var/folders/...' (macOS)
 * ```
 */
export const getTempDir = async (): Promise<string> => {
  const env = process.env['PAPER_GEN_TEMP_DIR'];
  if (env !== undefined && env.length > 0) {
    const { resolve } = await import('node:path');
    return resolve(env);
  }
  const { tmpdir } = await import('node:os');
  return tmpdir();
};