import { describe, expect, it } from 'vitest';
import { formatBigintBytes, formatOutputJobStatus, formatOutputJobTarget } from './columns';

describe('output job formatting', () => {
  it('formats bigint byte counts without Number casting', (): void => {
    expect(formatBigintBytes(null)).toBe('—');
    expect(formatBigintBytes(512n)).toBe('512 B');
    expect(formatBigintBytes(1536n)).toBe('1.5 KB');
    expect(formatBigintBytes(5n * 1024n * 1024n)).toBe('5.0 MB');
    expect(formatBigintBytes(2n * 1024n * 1024n * 1024n)).toBe('2.0 GB');
  });

  it('maps status and target labels', (): void => {
    expect(formatOutputJobStatus('QUEUED')).toBe('대기');
    expect(formatOutputJobStatus('RUNNING')).toBe('실행 중');
    expect(formatOutputJobStatus('COMPLETED')).toBe('완료');
    expect(formatOutputJobStatus('FAILED')).toBe('실패');
    expect(formatOutputJobStatus('CANCELLED')).toBe('취소됨');
    expect(formatOutputJobTarget('BOOK')).toBe('북');
    expect(formatOutputJobTarget('DOCUMENT')).toBe('문서');
    expect(formatOutputJobTarget('BOOK_PACKAGE')).toBe('북 패키지');
  });
});
