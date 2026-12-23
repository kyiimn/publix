import { expect, test } from '@playwright/test';
import {
  assignTitleRole,
  bootstrapCompanyAndAdmin,
  createDocument,
  createEdition,
  createSystemUser,
  createTitle,
  deleteSystemCompany,
  expectOk,
  getDocumentContent,
  listDocuments,
  loginUser,
  putDocumentContent,
  request,
  uploadFont,
  type BootstrapResult,
} from '../lib/api';
import { loadExampleFont } from '../lib/fixtures';
import { DEFAULT_E2E_PASSWORD, getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';
import type { BookDto, EditionDto, UserDto } from '../lib/types';

const seededDocument = (label: string): Record<string, unknown> => ({
  width: 152,
  height: 225,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontSize: 4 },
  pages: [
    {
      id: `page-${label}`,
      width: 152,
      height: 225,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    },
  ],
});

test.describe.serial('발행 초기화 딥 플로우 E2E (D3·D5·D9)', () => {
  let cfg: DtpE2eConfig;
  let ctx: BootstrapResult;
  let planner: UserDto;
  let plannerToken = '';
  let titleUid = '';
  let sourceEditionUid = '';
  let sourceDocumentUid = '';
  let templateUid = '';
  let templateName = '';

  test.beforeAll(async () => {
    cfg = getDtpE2eConfig();
    ctx = await bootstrapCompanyAndAdmin(cfg.apiUrl, 'Initialize E2E');
    planner = await createSystemUser(cfg.apiUrl, ctx.company.uid, {
      loginId: `planner-${ctx.unique}`,
      password: DEFAULT_E2E_PASSWORD,
      name: 'Initialize Planner',
      companyRole: 'MEMBER',
    });
    plannerToken = await loginUser(cfg.apiUrl, planner.loginId, DEFAULT_E2E_PASSWORD);
    await uploadFont(ctx.adminToken, cfg.apiUrl, {
      name: 'E2E Myoungjo',
      fileBuffer: await loadExampleFont(cfg.workspaceRoot, 'myoungjo'),
      fileName: 'e2e-myoungjo.ttf',
    });

    const assignment = await request(cfg.apiUrl, '/admin/role-assignments', {
      method: 'POST',
      token: ctx.adminToken,
      body: { userUid: planner.uid, role: 'PLANNER', effect: 'ALLOW' },
    });
    expectOk(assignment, 'assign company PLANNER');

    const title = await createTitle(ctx.adminToken, cfg.apiUrl, {
      name: `Initialize Title ${ctx.unique}`,
      publicationType: 'BOOK',
    });
    titleUid = title.uid;
    await assignTitleRole(ctx.adminToken, cfg.apiUrl, {
      userUid: planner.uid,
      titleUid,
      role: 'VIEWER',
    });
    const edition = await createEdition(ctx.adminToken, cfg.apiUrl, {
      titleUid,
      publicationType: 'BOOK',
      name: 'Seed Edition',
      printingNo: 1,
    });
    sourceEditionUid = edition.uid;
    const doc = await createDocument(plannerToken, cfg.apiUrl, {
      editionUid: sourceEditionUid,
      title: 'Seed Document',
    });
    sourceDocumentUid = doc.uid;
    const saved = await putDocumentContent(
      plannerToken,
      cfg.apiUrl,
      sourceDocumentUid,
      seededDocument('seed'),
      1,
    );
    expect(saved.version).toBe(2);
    templateName = `Saved Template ${ctx.unique}`;
  });

  test.afterAll(async () => {
    if (cfg !== undefined && ctx !== undefined) {
      await deleteSystemCompany(cfg.apiUrl, ctx.company.uid).catch(() => undefined);
    }
  });

  test('편집기에서 템플릿 저장 → 북 구성 템플릿 → 마법사 초기화 → 첫 문서 편집기 진입', async ({ page }) => {
    await page.goto(`${cfg.uiUrl}/login`);
    await page.locator('#id').fill(planner.loginId);
    await page.locator('#password').fill(DEFAULT_E2E_PASSWORD);
    await page.getByRole('button', { name: '로그인' }).click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 20_000 });
    const accessCookie = (await page.context().cookies()).find(
      (cookie) => cookie.name === 'access_token',
    );
    const cookieValue = accessCookie?.value;
    expect(cookieValue).toBeTruthy();
    if (!cookieValue) throw new Error('access_token cookie missing');
    plannerToken = cookieValue;

    await page.goto(`${cfg.uiUrl}/editor/${sourceDocumentUid}`);
    await page.locator('x-layout-document').first().waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: '템플릿으로 저장' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('템플릿 이름').fill(templateName);
    await dialog.locator('#templateScope').click();
    await page.getByRole('option', { name: '업체 공용' }).click();
    await dialog.getByRole('button', { name: '저장' }).click();
    await dialog.getByRole('button', { name: '작성 화면에서 열기' }).waitFor();

    const templatesResponse = await request(
      cfg.apiUrl,
      `/document-templates?titleUid=${encodeURIComponent(titleUid)}`,
      { token: plannerToken },
    );
    const templates = expectOk<{ items: Array<{ uid: string; name: string }> }>(
      templatesResponse,
      'list document templates',
    );
    const template = templates.items.find((item) => item.name === templateName);
    expect(template).toBeDefined();
    if (!template) throw new Error('saved template not found');
    templateUid = template.uid;

    const compositionName = `Composition ${ctx.unique}`;
    const composition = expectOk<{ uid: string; items: Array<{ uid: string }> }>(
      await request(cfg.apiUrl, '/book-compositions', {
        method: 'POST',
        token: plannerToken,
        body: {
          name: compositionName,
          titleUid,
          items: [
            {
              documentTemplateUid: templateUid,
              documentName: '1장',
              assigneeUserUid: planner.uid,
              expectedPages: 12,
            },
            {
              documentTemplateUid: templateUid,
              documentName: '2장',
              isStyleSource: true,
              expectedPages: 24,
            },
          ],
        },
      }),
      'create book composition',
    );

    await page.goto(`${cfg.uiUrl}/`);
    await page.getByRole('button', { name: '출판물', exact: true }).click();
    await page.getByRole('heading', { name: '출판물' }).waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: '새 발행본 만들기' }).click();
    const wizard = page.getByRole('dialog');
    await wizard.getByRole('heading', { name: '새 발행본 만들기' }).waitFor();

    await wizard.locator('#init-title').click();
    await page.getByRole('option', { name: /Initialize Title/ }).click();
    await wizard.getByRole('button', { name: '다음' }).click();

    await wizard.locator('#init-edition-name').fill('딥 초기화 초판');
    await wizard.locator('#init-printing-no').fill('1');
    await wizard.locator('#init-book-name').fill('딥 초기화 북');
    await wizard.getByRole('button', { name: '다음' }).click();

    await wizard.locator('#init-base-template').click();
    await page.getByRole('option', { name: new RegExp(templateName) }).click();
    await wizard.getByRole('button', { name: '다음' }).click();

    await wizard.locator('#init-composition').click();
    await page.getByRole('option', { name: new RegExp(compositionName) }).click();
    await expect(wizard.getByLabel('1번 문서명')).toHaveValue('1장');
    await wizard.getByRole('button', { name: '다음' }).click();

    await wizard.getByRole('button', { name: '발행본 만들기' }).click();
    await page.waitForURL((url) => url.pathname.startsWith('/editor/'), { timeout: 30_000 });
    const firstDocumentUid = page.url().split('/editor/')[1] ?? '';
    expect(firstDocumentUid).not.toBe('');

    const firstDoc = expectOk<{ uid: string; editionUid: string }>(
      await request(cfg.apiUrl, `/documents/${firstDocumentUid}`, { token: plannerToken }),
      'get initialized first document',
    );
    const edition = expectOk<EditionDto>(
      await request(cfg.apiUrl, `/editions/${firstDoc.editionUid}`, { token: plannerToken }),
      'get initialized edition',
    );
    expect(edition.status).toBe('DRAFT');
    expect(edition.titleUid).toBe(titleUid);

    const initializedDocs = await listDocuments(plannerToken, cfg.apiUrl, edition.uid);
    expect(initializedDocs).toHaveLength(2);
    const assignedDoc = initializedDocs.find((doc) => doc.uid === firstDocumentUid);
    const unassignedDoc = initializedDocs.find((doc) => doc.uid !== firstDocumentUid);
    expect(assignedDoc?.assignedUserUid).toBe(planner.uid);
    expect(unassignedDoc).toBeDefined();
    expect(unassignedDoc?.assignedUserUid).toBeNull();
    const secondDocumentUid = unassignedDoc?.uid ?? '';
    const firstContent = await getDocumentContent(plannerToken, cfg.apiUrl, firstDocumentUid);
    expect(firstContent.data).toMatchObject({ width: 152, height: 225 });

    const books = expectOk<{
      items: Array<{
        uid: string;
        documentCount: number;
        sourceCompositionUid: string | null;
      }>;
    }>(
      await request(
        cfg.apiUrl,
        `/books?editionUid=${encodeURIComponent(edition.uid)}`,
        { token: plannerToken },
      ),
      'list initialized books',
    );
    expect(books.items).toHaveLength(1);
    expect(books.items[0]?.documentCount).toBe(2);
    expect(books.items[0]?.sourceCompositionUid).toBe(composition.uid);
    const bookDetail = expectOk<BookDto>(
      await request(cfg.apiUrl, `/books/${books.items[0]!.uid}`, { token: plannerToken }),
      'get initialized book',
    );
    expect(bookDetail.styleSourceDocUid).toBe(secondDocumentUid);
    expect(bookDetail.sourceCompositionUid).toBe(composition.uid);
    expect(bookDetail.documents.map((entry) => entry.sourceSlotUid)).toEqual(
      composition.items.map((item) => item.uid),
    );
    expect(bookDetail.documents.map((entry) => entry.expectedPages)).toEqual([12, 24]);

    const assignments = expectOk<{
      items: Array<{ role: string; userUid: string | null; editionUid: string | null }>;
    }>(
      await request(
        cfg.apiUrl,
        `/admin/role-assignments?editionUid=${encodeURIComponent(edition.uid)}`,
        { token: ctx.adminToken },
      ),
      'list initialized assignments',
    );
    expect(assignments.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'EDITOR',
          userUid: planner.uid,
          editionUid: edition.uid,
        }),
      ]),
    );

    await page.locator('x-layout-document').first().waitFor({ timeout: 30_000 });
  });

  test('마법사에서 새 용지 규격(여백·도련)을 설정해 템플릿을 만들고 초기화한다', async ({ page }) => {
    await page.goto(`${cfg.uiUrl}/login`);
    await page.locator('#id').fill(planner.loginId);
    await page.locator('#password').fill(DEFAULT_E2E_PASSWORD);
    await page.getByRole('button', { name: '로그인' }).click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 20_000 });

    await page.getByRole('button', { name: '출판물', exact: true }).click();
    await page.getByRole('heading', { name: '출판물' }).waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: '새 발행본 만들기' }).click();
    const wizard = page.getByRole('dialog');
    await wizard.getByRole('heading', { name: '새 발행본 만들기' }).waitFor();

    await wizard.locator('#init-title').click();
    await page.getByRole('option', { name: /Initialize Title/ }).click();
    await wizard.getByRole('button', { name: '다음' }).click();

    const editionName = `스펙 초판 ${ctx.unique}`;
    await wizard.locator('#init-edition-name').fill(editionName);
    await wizard.locator('#init-printing-no').fill('1');
    await wizard.getByRole('button', { name: '다음' }).click();

    await wizard.getByRole('button', { name: '새 용지 규격 설정…' }).click();
    const specDialog = page.getByRole('dialog').filter({ hasText: '문서 규격 설정' });
    await specDialog.getByRole('heading', { name: '문서 규격 설정' }).waitFor();
    await specDialog.getByRole('button', { name: '확인' }).click();

    const templateName = `스펙 템플릿 ${ctx.unique}`;
    const templateDialog = page
      .getByRole('dialog')
      .filter({ hasText: '용지 규격으로 템플릿 만들기' });
    await templateDialog.getByRole('heading', { name: '용지 규격으로 템플릿 만들기' }).waitFor();
    await templateDialog.getByLabel('템플릿 이름').fill(templateName);
    await templateDialog.getByRole('button', { name: '만들기' }).click();
    await templateDialog.waitFor({ state: 'hidden', timeout: 20_000 });
    await expect(wizard.locator('#init-base-template')).toContainText(templateName);
    await wizard.getByRole('button', { name: '다음' }).click();

    await expect(wizard.getByLabel('1번 문서명')).toHaveValue('1장');
    await wizard.getByRole('button', { name: '다음' }).click();
    await wizard.getByRole('button', { name: '발행본 만들기' }).click();
    await page.waitForURL((url) => url.pathname.startsWith('/editor/'), { timeout: 30_000 });
    const firstDocumentUid = page.url().split('/editor/')[1] ?? '';
    expect(firstDocumentUid).not.toBe('');

    const cookies = await page.context().cookies();
    const accessToken = cookies.find((cookie) => cookie.name === 'access_token')?.value ?? '';
    plannerToken = accessToken;
    const content = await getDocumentContent(plannerToken, cfg.apiUrl, firstDocumentUid);
    expect(content.data).toMatchObject({
      width: 210,
      height: 297,
      paddingTop: 10,
      paddingRight: 10,
      paddingBottom: 10,
      paddingLeft: 10,
      bleedTop: 3,
      bleedRight: 3,
      bleedBottom: 3,
      bleedLeft: 3,
    });
  });

  test('newTitle 경로로 한 트랜잭션에서 새 출판물과 발행 단위를 초기화한다', async () => {
    expect(templateUid).not.toBe('');
    const newTitleName = `Wizard New Title ${ctx.unique}`;
    const response = await request(cfg.apiUrl, '/editions/initialize', {
      method: 'POST',
      token: plannerToken,
      body: {
        newTitle: { name: newTitleName, publicationType: 'BOOK' },
        edition: { name: '신규 초판', printingNo: 1, trimWidthMm: 152, trimHeightMm: 225 },
        bookName: '신규 북',
        items: [{ documentTemplateUid: templateUid, documentName: '1장' }],
      },
    });
    const result = expectOk<{
      edition: EditionDto;
      documents: Array<{ uid: string }>;
      book: { documentCount: number } | null;
      createdTitle: { name: string } | null;
      assignments: unknown[];
    }>(response, 'initialize new title');
    expect(result.createdTitle?.name).toBe(newTitleName);
    expect(result.edition.status).toBe('DRAFT');
    expect(result.documents).toHaveLength(1);
    expect(result.book?.documentCount).toBe(1);
  });
});
