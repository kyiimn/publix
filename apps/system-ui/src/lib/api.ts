/**
 * API client for system-ui.
 * Configurable origin via VITE_API_ORIGIN env var.
 * Handles envelope unwrapping, 204 No Content, and 422 field errors.
 */

/**
 * Build a URL query string from an object, skipping undefined/null values.
 *
 * @example
 * buildQueryString({ page: 1, limit: 20, search: undefined })
 * // => '?page=1&limit=20'
 */
export const buildQueryString = (
  params: Record<string, string | number | boolean | undefined | null>,
): string => {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      searchParams.set(key, String(value));
    }
  }
  const qs = searchParams.toString();
  return qs ? `?${qs}` : '';
};

const API_PATH = '/system';

/** Lazily read so vi.stubEnv can override at test time. */
const getApiOrigin = (): string => import.meta.env.VITE_API_ORIGIN || '';

/**
 * Error thrown for non-OK API responses.
 * On 422, `fieldErrors` contains per-field validation messages.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string[]>;

  constructor(
    status: number,
    message: string,
    fieldErrors: Record<string, string[]> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

/**
 * Generic fetch wrapper with envelope unwrapping and error handling.
 *
 * - 204 No Content → returns `undefined`
 * - 200-299 with `{ ok, data }` envelope → returns `data`
 * - 200-299 without envelope → returns parsed body as-is
 * - 422 Validation Error → throws `ApiError` with `fieldErrors`
 * - Other errors → throws `ApiError` with status and message
 *
 * @template T - Expected response data type
 * @param endpoint - API path relative to `/system` (e.g. `/users`)
 * @param options - Fetch options
 */
export const fetchApi = async <T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T | undefined> => {
  const url = `${getApiOrigin()}${API_PATH}${endpoint}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (response.status === 204) {
    return undefined;
  }

  if (!response.ok) {
    if (response.status === 422) {
      const body: unknown = await response.json().catch(() => null);
      if (
        typeof body === 'object' &&
        body !== null &&
        'errors' in body &&
        typeof (body as Record<string, unknown>).errors === 'object' &&
        (body as Record<string, unknown>).errors !== null
      ) {
        const { message, errors } = body as {
          ok: false;
          message: string;
          errors: Record<string, string[]>;
        };
        throw new ApiError(422, message, errors);
      }
      throw new ApiError(422, 'Validation error');
    }

    const text = await response.text().catch(() => '');
    throw new ApiError(response.status, text || `HTTP ${response.status}`);
  }

  const body: unknown = await response.json();

  if (
    typeof body === 'object' &&
    body !== null &&
    'ok' in body &&
    'data' in body
  ) {
    const envelope = body as { ok: boolean; data: unknown };
    return envelope.data as T;
  }

  return body as T;
};