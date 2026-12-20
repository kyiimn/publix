import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DtpE2eConfig = {
  apiUrl: string;
  uiUrl: string;
  systemUrl: string;
  workspaceRoot: string;
};

/**
 * Resolves DTP E2E endpoint configuration from environment overrides.
 *
 * @returns API, layout UI, system console origins and the workspace root path.
 * @throws {Error} When `DTP_E2E_*` overrides are malformed (never thrown today).
 *
 * @example
 * ```ts
 * const { apiUrl, uiUrl } = getDtpE2eConfig();
 * ```
 */
export const getDtpE2eConfig = (): DtpE2eConfig => {
  const here = dirname(fileURLToPath(import.meta.url));
  return {
    apiUrl: process.env.DTP_E2E_API_URL ?? 'http://localhost:3100',
    uiUrl: process.env.DTP_E2E_UI_URL ?? 'http://localhost:5273',
    systemUrl: process.env.DTP_E2E_SYSTEM_URL ?? 'http://localhost:5274',
    workspaceRoot: resolve(here, '../../..'),
  };
};

export const DEFAULT_E2E_PASSWORD = 'e2e-Password-123!';
