/**
 * Sub-path deployment helpers for `VITE_BASE_PATH`.
 *
 * `VITE_BASE_PATH` is a single source of truth shared by three consumers with
 * different formatting requirements:
 *
 * 1. Vite `base` — requires a trailing slash (`/publix/`).
 * 2. TanStack Router `basepath` — expects no trailing slash (`/publix`).
 * 3. Browser `window.location.pathname` comparisons — must strip the prefix
 *    before matching route-local paths such as `/admin`.
 *
 * These helpers normalize the raw env value once and expose the exact shape
 * each consumer needs, so a value like `publix/` or `/publix/` cannot produce
 * mismatched asset URLs and route prefixes.
 *
 * @module base-path
 */

/**
 * Normalize a raw `VITE_BASE_PATH` value into a TanStack Router basepath.
 *
 * Accepts an empty value, a value with or without a leading slash, and any
 * number of trailing slashes. Root deployment always resolves to `'/'`.
 *
 * @param raw - Raw environment value (`undefined`/`null`/empty for root deployment).
 * @returns Normalized basepath — `'/'` for root, otherwise `'/<segment>...'` without a trailing slash.
 * @throws Never throws — malformed input is coerced into a valid path.
 *
 * @example
 * ```ts
 * normalizeBasePath(undefined);   // '/'
 * normalizeBasePath('publix');    // '/publix'
 * normalizeBasePath('/a/b///');   // '/a/b'
 * ```
 */
export const normalizeBasePath = (raw: string | undefined | null): string => {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '' || trimmed === '/') return '/';

  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailingSlash = withLeadingSlash.replace(/\/+$/, '');

  return withoutTrailingSlash === '' ? '/' : withoutTrailingSlash;
};

/**
 * Convert a normalized basepath into the trailing-slash form required by Vite's `base` option.
 *
 * @param basePath - Normalized basepath from {@link normalizeBasePath}.
 * @returns Vite `base` value — `'/'` for root, otherwise `'/<segment>.../'`.
 * @throws Never throws.
 *
 * @example
 * ```ts
 * toViteBase('/');        // '/'
 * toViteBase('/publix');  // '/publix/'
 * ```
 */
export const toViteBase = (basePath: string): string =>
  basePath === '/' ? '/' : `${basePath}/`;

/**
 * Remove the deployment base path from a browser pathname.
 *
 * Route components compare `window.location.pathname` against route-local
 * paths (`/admin`, `/editor`, ...). Under a sub-path deployment the browser
 * reports `/publix/admin`, so the prefix must be removed before comparison.
 * A pathname outside the base is returned unchanged rather than truncated.
 *
 * @param pathname - Browser pathname (for example `window.location.pathname`).
 * @param basePath - Deployment base path (`VITE_BASE_PATH`, `import.meta.env.BASE_URL`, or a normalized value).
 * @returns Pathname relative to the deployment base, always starting with `/`.
 * @throws Never throws.
 *
 * @example
 * ```ts
 * stripBasePath('/publix/editor/abc', '/publix'); // '/editor/abc'
 * stripBasePath('/publix', '/publix');            // '/'
 * stripBasePath('/planner', '/');                 // '/planner'
 * stripBasePath('/publixx/editor', '/publix');    // '/publixx/editor' (not under base)
 * ```
 */
export const stripBasePath = (pathname: string, basePath: string): string => {
  const normalized = normalizeBasePath(basePath);
  if (normalized === '/') return pathname === '' ? '/' : pathname;
  if (pathname === normalized) return '/';
  if (pathname.startsWith(`${normalized}/`)) {
    return pathname.slice(normalized.length);
  }
  return pathname;
};
