/**
 * Validates an HTTP(S) URL using the WHATWG URL parser.
 *
 * Rejects whitespace-containing strings, non-HTTP(S) schemes, empty hosts,
 * and single-label hosts other than `localhost`.
 *
 * @param value - Candidate URL string.
 * @returns True when `value` is a valid http(s) URL with an acceptable hostname.
 * @throws This function does not throw.
 */
export const isValidHttpUrl = (value: string): boolean => {
  if (value.length === 0 || /\s/.test(value)) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname;
  if (host.length === 0) return false;
  if (host === 'localhost') return true;
  return host.includes('.') && !host.startsWith('.') && !host.endsWith('.');
};
