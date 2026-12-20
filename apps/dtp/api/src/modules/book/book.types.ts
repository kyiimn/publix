import { ErrorCode, HttpError } from "@publix/core";

/**
 * 배치 저장에서 잠금·버전 충돌이 발생했을 때 충돌 문서 UID 목록을 함께 전달하는 오류.
 */
export class BookBatchConflictError extends HttpError {
  readonly conflicts: string[];

  /**
   * @param conflicts - 잠금·버전 충돌이 발생한 문서 UID 목록
   */
  constructor(conflicts: string[]) {
    super(
      409,
      `Batch update conflict for ${conflicts.length} document(s)`,
      ErrorCode.BOOK_BATCH_CONFLICT,
    );
    this.conflicts = conflicts;
  }
}
