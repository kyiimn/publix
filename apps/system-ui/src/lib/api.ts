/**
 * API client for system-ui.
 * Uses bigintFetch for endpoints that return BigInt fields.
 * @see ../../RULES.md#bigint-json
 */

const API_BASE = '/system/api';

/**
 * Generic fetch wrapper with error handling.
 * @template T - Expected response type
 * @param endpoint - API path (relative to API_BASE)
 * @param options - Fetch options
 * @returns Parsed JSON response
 * @throws {Error} On non-OK responses
 */
export const fetchApi = async <T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T> => {
  const url = `${API_BASE}${endpoint}`;
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
    ...options,
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`API error ${response.status}: ${body}`);
  }

  return response.json() as Promise<T>;
};