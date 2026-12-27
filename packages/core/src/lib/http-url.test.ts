import { describe, expect, it } from 'vitest';
import { isValidHttpUrl } from './http-url.js';

describe('isValidHttpUrl', () => {
  it('accepts fully-qualified http(s) URLs and localhost', () => {
    expect(isValidHttpUrl('https://example.com/profile.icc')).toBe(true);
    expect(isValidHttpUrl('http://sub.example.com:8080/a?b=1')).toBe(true);
    expect(isValidHttpUrl('http://localhost:3000/profile.icc')).toBe(true);
    expect(isValidHttpUrl('https://127.0.0.1/profile.icc')).toBe(true);
    expect(isValidHttpUrl('http://[::1]/profile.icc')).toBe(true);
    expect(isValidHttpUrl('https://[2001:db8::1]:8443/profile.icc')).toBe(true);
    expect(isValidHttpUrl('HTTPS://example.com/profile.icc')).toBe(true);
  });

  it('rejects single-label hosts, whitespace, missing hosts, and non-http schemes', () => {
    for (const invalid of [
      '',
      'https://',
      'https://x',
      'https://example.com/a b.icc',
      ' https://example.com/a.icc',
      'ftp://example.com/a.icc',
      'https://.example.com/a.icc',
      'https://example.com./a.icc',
      'http://[]/a.icc',
    ]) {
      expect(isValidHttpUrl(invalid)).toBe(false);
    }
  });
});
