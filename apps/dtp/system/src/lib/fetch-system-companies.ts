import { bigintFetch, createLogger } from '@publix/core';
import type { CompanyListResponse, SystemCompanyResponse } from '@publix/dtp-dto';

const logger = createLogger('SystemCompanies');

const COMPANY_SELECTOR_LIMIT = 100;

/**
 * Fetches up to 100 companies sorted by name for selector dropdowns.
 *
 * @returns Company items, or an empty array when the request fails.
 * @throws This function does not throw; failures are logged as warnings.
 */
export const fetchSystemCompanies = async (): Promise<SystemCompanyResponse[]> => {
  try {
    const result = await bigintFetch<CompanyListResponse>(
      `/system/companies?sortBy=name&sortOrder=asc&limit=${COMPANY_SELECTOR_LIMIT}`,
    );
    return result?.items ?? [];
  } catch (err) {
    logger.warn('Failed to fetch companies for selector', { error: err });
    return [];
  }
};
