import { describe, expect, it } from 'vitest';
import { formatFileSize } from './columns';

describe('formatFileSize', () => {
  it('formats bytes, kilobytes, and megabytes', (): void => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});
