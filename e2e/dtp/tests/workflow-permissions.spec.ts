import { expect, test } from '@playwright/test';
import {
  assignTitleRole,
  bootstrapCompanyAndAdmin,
  changeEditionStatus,
  createDocument,
  createEdition,
  createSystemUser,
  createTitle,
  deleteSystemCompany,
  expectError,
  forkEdition,
  getDocumentContent,
  getEdition,
  getTitle,
  listDocuments,
  loginUser,
  putDocumentContent,
  putDocumentContentRaw,
  request,
  type BootstrapResult,
} from '../lib/api';
import { DEFAULT_E2E_PASSWORD, getDtpE2eConfig, type DtpE2eConfig } from '../lib/env';
import type { DocumentDto, UserDto } from '../lib/types';

const minimalDocument = (label: string): Record<string, unknown> => ({
  width: 100,
  height: 150,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontSize: 4 },
  pages: [
    {
      id: `page-${label}`,
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    },
  ],
});

test.describe.serial('상태·권한 E2E (설계 §6.3)', () => {
  let cfg: DtpE2eConfig;
  let ctx: BootstrapResult;
  let editor: UserDto;
  let noRole: UserDto;
  let editorToken = '';
  let noRoleToken = '';
  let titleUid = '';
  let editionUid = '';
  let documentUid = '';

  test.beforeAll(async () => {
    cfg = getDtpE2eConfig();
    ctx = await bootstrapCompanyAndAdmin(cfg.apiUrl, 'Workflow E2E');
    editor = await createSystemUser(cfg.apiUrl, ctx.company.uid, {
      loginId: `editor-${ctx.unique}`,
      password: DEFAULT_E2E_PASSWORD,
      name: 'Workflow Editor',
      companyRole: 'MEMBER',
    });
    noRole = await createSystemUser(cfg.apiUrl, ctx.company.uid, {
      loginId: `norole-${ctx.unique}`,
      password: DEFAULT_E2E_PASSWORD,
      name: 'Workflow Observer',
      companyRole: 'MEMBER',
    });
    editorToken = await loginUser(cfg.apiUrl, editor.loginId, DEFAULT_E2E_PASSWORD);
    noRoleToken = await loginUser(cfg.apiUrl, noRole.loginId, DEFAULT_E2E_PASSWORD);
  });

  test.afterAll(async () => {
    if (cfg !== undefined && ctx !== undefined) {
      await deleteSystemCompany(cfg.apiUrl, ctx.company.uid).catch(() => undefined);
    }
  });

  test('로그인 → 출판물/발행본/편집 → 상태 전이 → 409 차단 → fork → 새 발행본 편집', async () => {
    const title = await createTitle(ctx.adminToken, cfg.apiUrl, {
      name: `Workflow Title ${ctx.unique}`,
      publicationType: 'BOOK',
    });
    titleUid = title.uid;

    const assignment = await assignTitleRole(ctx.adminToken, cfg.apiUrl, {
      userUid: editor.uid,
      titleUid,
      role: 'EDITOR',
    });
    expect(assignment.role).toBe('EDITOR');
    expect(assignment.userUid).toBe(editor.uid);
    expect(assignment.effect).toBe('ALLOW');

    const edition = await createEdition(ctx.adminToken, cfg.apiUrl, {
      titleUid,
      publicationType: 'BOOK',
      name: '1st Printing',
      printingNo: 1,
      trimWidthMm: 100,
      trimHeightMm: 150,
      bindingType: 'SADDLE_STITCH',
      paperThicknessMm: 0.095,
    });
    editionUid = edition.uid;
    expect(edition.status).toBe('DRAFT');

    // DRAFT: EDITOR creates a document and saves content.
    const createdDoc = await createDocument(editorToken, cfg.apiUrl, {
      editionUid,
      title: 'Chapter 1',
    });
    documentUid = createdDoc.uid;
    expect(createdDoc.version).toBe(1);

    const initialContent = await getDocumentContent(editorToken, cfg.apiUrl, documentUid);
    expect(initialContent.version).toBe(1);
    const saved = await putDocumentContent(
      editorToken,
      cfg.apiUrl,
      documentUid,
      minimalDocument('draft'),
      1,
    );
    expect(saved.version).toBe(2);
    const reloaded = await getDocumentContent(editorToken, cfg.apiUrl, documentUid);
    expect(reloaded.version).toBe(2);
    expect(reloaded.data).toMatchObject({ width: 100, height: 150 });

    // DRAFT → IN_REVIEW (EDITOR role allowed).
    const inReview = await changeEditionStatus(editorToken, cfg.apiUrl, editionUid, 'IN_REVIEW');
    expect(inReview.status).toBe('IN_REVIEW');

    // IN_REVIEW: EDITOR save rejected with 409 EDITION_NOT_EDITABLE.
    const blockedInReview = await putDocumentContentRaw(
      editorToken,
      cfg.apiUrl,
      documentUid,
      minimalDocument('in-review'),
      2,
    );
    expectError(blockedInReview, 409, 'EDITION_NOT_EDITABLE');

    // IN_REVIEW: EDITOR cannot approve (APPROVER role required).
    const editorApprove = await request(cfg.apiUrl, `/editions/${editionUid}/status`, {
      method: 'PATCH',
      token: editorToken,
      body: { to: 'APPROVED' },
    });
    expectError(editorApprove, 403, 'ROLE_DENIED');

    const approved = await changeEditionStatus(ctx.adminToken, cfg.apiUrl, editionUid, 'APPROVED');
    expect(approved.status).toBe('APPROVED');

    const published = await changeEditionStatus(ctx.adminToken, cfg.apiUrl, editionUid, 'PUBLISHED');
    expect(published.status).toBe('PUBLISHED');

    // PUBLISHED: every save is rejected with 409 EDITION_IMMUTABLE.
    const blockedPublished = await putDocumentContentRaw(
      editorToken,
      cfg.apiUrl,
      documentUid,
      minimalDocument('published'),
      2,
    );
    expectError(blockedPublished, 409, 'EDITION_IMMUTABLE');

    const adminMetaPatch = await request(cfg.apiUrl, `/editions/${editionUid}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { name: 'Should Not Change' },
    });
    expectError(adminMetaPatch, 409, 'EDITION_IMMUTABLE');

    // FORK: new DRAFT edition copying the published source.
    const forked = await forkEdition(ctx.adminToken, cfg.apiUrl, editionUid, {
      forkReason: 'REVISION',
      name: '2nd Printing',
      printingNo: 2,
    });
    expect(forked.status).toBe('DRAFT');
    expect(forked.parentEditionUid).toBe(editionUid);
    expect(forked.printingNo).toBe(2);

    const forkedDocs = await listDocuments(ctx.adminToken, cfg.apiUrl, forked.uid);
    expect(forkedDocs.length).toBe(1);
    const forkedDoc = forkedDocs[0] as DocumentDto;
    expect(forkedDoc.uid).not.toBe(documentUid);

    const forkedContent = await getDocumentContent(editorToken, cfg.apiUrl, forkedDoc.uid);
    expect(forkedContent.version).toBe(1);
    const forkedSave = await putDocumentContent(
      editorToken,
      cfg.apiUrl,
      forkedDoc.uid,
      minimalDocument('forked'),
      forkedContent.version,
    );
    expect(forkedSave.version).toBe(2);
    const forkedReloaded = await getDocumentContent(editorToken, cfg.apiUrl, forkedDoc.uid);
    expect(forkedReloaded.version).toBe(2);
    expect(forkedReloaded.data).toMatchObject({ pages: [{ id: 'page-forked' }] });

    // The published source document stays untouched.
    const sourceAfterFork = await getDocumentContent(ctx.adminToken, cfg.apiUrl, documentUid);
    expect(sourceAfterFork.version).toBe(2);
    expect(sourceAfterFork.data).toMatchObject({ pages: [{ id: 'page-draft' }] });
  });

  test('무권한 사용자는 모든 단계에서 403으로 차단된다', async () => {
    // Title scope
    expectError(
      await request(cfg.apiUrl, `/titles/${titleUid}`, { token: noRoleToken }),
      403,
      'ROLE_DENIED',
    );
    // Edition scope
    expectError(
      await request(cfg.apiUrl, `/editions/${editionUid}`, { token: noRoleToken }),
      403,
      'ROLE_DENIED',
    );
    expectError(
      await request(cfg.apiUrl, '/editions', {
        method: 'POST',
        token: noRoleToken,
        body: { titleUid, publicationType: 'BOOK', name: 'Unauthorized Edition', printingNo: 1 },
      }),
      403,
      'ROLE_DENIED',
    );
    expectError(
      await request(cfg.apiUrl, `/editions/${editionUid}/status`, {
        method: 'PATCH',
        token: noRoleToken,
        body: { to: 'IN_REVIEW' },
      }),
      403,
      'ROLE_DENIED',
    );
    expectError(
      await request(cfg.apiUrl, `/editions/${editionUid}/fork`, {
        method: 'POST',
        token: noRoleToken,
        body: { forkReason: 'REVISION', name: 'Unauthorized Fork' },
      }),
      403,
      'ROLE_DENIED',
    );

    // Document/edition reads & writes
    expectError(
      await request(cfg.apiUrl, `/documents?editionUid=${editionUid}`, { token: noRoleToken }),
      403,
      'ROLE_DENIED',
    );
    expectError(
      await request(cfg.apiUrl, '/documents', {
        method: 'POST',
        token: noRoleToken,
        body: { editionUid, title: 'Unauthorized Doc' },
      }),
      403,
      'ROLE_DENIED',
    );
    expectError(
      await request(cfg.apiUrl, `/documents/${documentUid}/content`, { token: noRoleToken }),
      403,
      'ROLE_DENIED',
    );
    expectError(
      await putDocumentContentRaw(noRoleToken, cfg.apiUrl, documentUid, minimalDocument('x'), 2),
      403,
      'ROLE_DENIED',
    );

    // Sanity: the admin can still read the title/edition.
    const title = await getTitle(ctx.adminToken, cfg.apiUrl, titleUid);
    expect(title.uid).toBe(titleUid);
    const edition = await getEdition(ctx.adminToken, cfg.apiUrl, editionUid);
    expect(edition.uid).toBe(editionUid);
  });
});
