import { describe, it, expect } from 'vitest';
import { getMimeType } from './mime.js';

describe('getMimeType', () => {
  it('maps jpg/jpeg to image/jpeg', () => {
    expect(getMimeType('jpg')).toBe('image/jpeg');
    expect(getMimeType('jpeg')).toBe('image/jpeg');
  });

  it('maps tif/tiff to image/tiff', () => {
    expect(getMimeType('tif')).toBe('image/tiff');
    expect(getMimeType('tiff')).toBe('image/tiff');
  });

  it('maps eps to application/postscript', () => {
    expect(getMimeType('eps')).toBe('application/postscript');
  });

  it('maps pdf and ai to application/pdf', () => {
    expect(getMimeType('pdf')).toBe('application/pdf');
    expect(getMimeType('ai')).toBe('application/pdf');
  });

  it('falls back to application/octet-stream for unmapped extensions', () => {
    expect(getMimeType('xyz')).toBe('application/octet-stream');
    expect(getMimeType('')).toBe('application/octet-stream');
  });
});
