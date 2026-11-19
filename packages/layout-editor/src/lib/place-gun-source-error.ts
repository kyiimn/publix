/**
 * `resolvePlaceGunItem` 실패를 `res` 프레임(code/message/details)으로 전달하기 위한 오류.
 *
 * mutation 이전(콘텐츠 fetch·조건 검증)에서만 발생하며, 호출자는 이 오류를
 * `ok: false` 응답으로 변환한다.
 */
export class PlaceGunSourceError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'PlaceGunSourceError';
  }
}
