import type { BookDocumentStatusInfo } from '../contexts/book-context';

/** 북 패널 행에 표시하는 문서 상태 값. */
export type BookDocumentStatus = 'open' | 'closed' | 'missing' | 'in-use' | 'modified';

export type ResolveBookDocumentStatusInput = {
  entryId: string;
  activeDocumentId: string | null;
  loadState: 'loaded' | 'missing';
  info: BookDocumentStatusInfo | undefined;
  now?: Date;
};

/**
 * 북 패널 문서 상태를 단일 규칙으로 판정한다.
 *
 * 우선순위: `missing` > `in-use`(만료되지 않은 타 사용자 잠금) > `open`(활성 문서)
 * > `modified`(문서 최종 저장 > 북 엔트리 최종 갱신) > `closed`.
 *
 * @param input - 판정에 필요한 문서 ID·활성 여부·로드 상태·잠금/타임스탬프·현재 시각
 * @returns 판정된 문서 상태
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * resolveBookDocumentStatus({
 *   entryId: 'd1', activeDocumentId: 'd1', loadState: 'loaded', info: undefined,
 * }); // → 'open'
 * ```
 */
export const resolveBookDocumentStatus = (
  input: ResolveBookDocumentStatusInput,
): BookDocumentStatus => {
  if (input.loadState === 'missing') return 'missing';

  const now = input.now ?? new Date();
  const info = input.info;
  if (info !== undefined && info.isLock && info.lockExpiresAt !== null) {
    const expiresAt = Date.parse(info.lockExpiresAt);
    if (!Number.isNaN(expiresAt) && expiresAt > now.getTime()) return 'in-use';
  }

  if (input.activeDocumentId !== null && input.entryId === input.activeDocumentId) return 'open';

  if (
    info !== undefined &&
    info.documentUpdatedAt !== null &&
    info.bookEntryUpdatedAt !== null
  ) {
    const documentUpdatedAt = Date.parse(info.documentUpdatedAt);
    const bookEntryUpdatedAt = Date.parse(info.bookEntryUpdatedAt);
    if (
      !Number.isNaN(documentUpdatedAt) &&
      !Number.isNaN(bookEntryUpdatedAt) &&
      documentUpdatedAt > bookEntryUpdatedAt
    ) {
      return 'modified';
    }
  }

  return 'closed';
};
