import { expect, test } from '@playwright/test';
import { deleteSystemCompany, expectOk, request } from '../lib/api';
import { DEFAULT_E2E_PASSWORD, getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';

test.describe.serial('WU-E01 부트스트랩 콘솔 UI — 업체 생성 → 기본 계정 → 로그인 → 편집기 진입', () => {
  let cfg: DtpE2eConfig;
  let companyUid = '';

  test.beforeAll(() => {
    cfg = getDtpE2eConfig();
  });

  test.afterAll(async () => {
    if (companyUid !== '') {
      await deleteSystemCompany(cfg.apiUrl, companyUid).catch(() => undefined);
    }
  });

  test('관리 콘솔에서 업체와 ADMIN 계정을 만든 뒤 DTP 편집기에 로그인한다', async ({ page }) => {
    const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const companyName = `UI Bootstrap Company ${unique}`;
    const loginId = `ui-admin-${unique}`;

    await page.goto(`${cfg.systemUrl}/company`);
    await page.getByRole('heading', { name: '업체 관리' }).waitFor({ timeout: 20_000 });

    await page.getByRole('button', { name: '업체 추가' }).click();
    await page.getByRole('heading', { name: '업체 추가' }).waitFor();
    await page.getByLabel(/업체명/).fill(companyName);
    await page.getByRole('button', { name: '저장' }).click();

    // After creation the console redirects to user management with the new company pre-selected.
    await page.waitForURL(
      (url) => url.pathname === '/user' && url.searchParams.has('companyUid'),
      { timeout: 20_000 },
    );
    companyUid = new URL(page.url()).searchParams.get('companyUid') ?? '';
    expect(companyUid).not.toBe('');

    await page.getByRole('heading', { name: '사용자 관리' }).waitFor();
    await expect(page.getByRole('status')).toContainText('기본 계정');

    await page.getByRole('button', { name: '사용자 추가' }).click();
    await page.getByRole('heading', { name: '사용자 추가' }).waitFor();
    await expect(page.locator('#companyRole')).toContainText('관리자');
    await page.locator('#loginId').fill(loginId);
    await page.locator('#password').fill(DEFAULT_E2E_PASSWORD);
    await page.locator('#passwordConfirm').fill(DEFAULT_E2E_PASSWORD);
    await page.locator('#user-name').fill('UI Admin');
    await page.getByRole('button', { name: '저장' }).click();

    await page.getByText(loginId).first().waitFor({ timeout: 20_000 });

    // Cross-check through the system API: the account is an ADMIN.
    const usersResponse = await request(
      cfg.apiUrl,
      `/system/companies/${companyUid}/users?sortBy=loginId&sortOrder=asc`,
    );
    const users = expectOk<{ items: Array<{ loginId: string; companyRole: string }>; total: number }>(
      usersResponse,
      'list system users',
    );
    expect(users.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ loginId, companyRole: 'ADMIN' }),
      ]),
    );

    // Log in to the DTP layout app with the bootstrap account and reach the title list.
    await page.goto(`${cfg.uiUrl}/login`);
    await page.locator('#id').fill(loginId);
    await page.locator('#password').fill(DEFAULT_E2E_PASSWORD);
    await page.getByRole('button', { name: '로그인' }).click();

    await page.waitForURL((url) => url.pathname === '/', { timeout: 20_000 });
    await page.getByRole('button', { name: '출판물', exact: true }).click();
    await page.getByRole('heading', { name: '출판물' }).waitFor({ timeout: 20_000 });
    await expect(page.getByText('UI Admin')).toBeVisible();
  });
});
