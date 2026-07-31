import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

/**
 * 환경 변수 `PAPER_GEN_TEMP_DIR`로 지정된 임시 디렉터리 경로를 반환한다.
 * 지정되지 않은 경우 시스템 임시 디렉터리(`os.tmpdir()`)를 사용한다.
 *
 * @returns 임시 디렉터리 절대 경로
 *
 * @example
 * ```ts
 * // PAPER_GEN_TEMP_DIR=/tmp/paper-gen 인 경우
 * const tmp = getTempDir(); // → '/tmp/paper-gen'
 *
 * // 미지정인 경우
 * const tmp = getTempDir(); // → '/tmp' (Linux) 또는 '/var/folders/...' (macOS)
 * ```
 */
export const getTempDir = (): string => {
  const env = process.env['PAPER_GEN_TEMP_DIR'];
  return env !== undefined && env.length > 0 ? resolve(env) : tmpdir();
};