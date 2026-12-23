import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { workspaceDocumentQuerySchema, type DtpRole, type EditionStatus } from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { DocumentService } from "@/modules/document/document.service";
import { BookService } from "@/modules/book/book.service";
import { WorkspaceService } from "./workspace.service";

const MINUTE_MS = 60_000;
const service = new WorkspaceService();
const companyUids: string[] = [];

const createCompany = async (): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `workspace-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

const createMember = async (companyUid: string, name: string): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId: `ws-${randomUUID()}`,
      password: "x",
      name,
      companyRole: "MEMBER",
    },
  });
  return {
    uid: row.uid,
    loginId: row.loginId,
    name,
    email: null,
    companyUid,
    deptUid: null,
    companyName: "Test",
    deptName: null,
    companyRole: "MEMBER",
    mcpLimit: 0,
    isUse: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};

const createTitle = async (companyUid: string, name = `T-${randomUUID()}`): Promise<string> =>
  (await prisma.title.create({ data: { companyUid, name } })).uid;

const createEdition = async (
  companyUid: string,
  titleUid: string,
  name: string,
  status: EditionStatus = "DRAFT",
): Promise<string> =>
  (await prisma.edition.create({ data: { companyUid, titleUid, name, status } })).uid;

const createDocument = async (
  companyUid: string,
  editionUid: string,
  title: string,
  extra: { assignedUserUid?: string; lockUserUid?: string; lockOffsetMs?: number } = {},
): Promise<string> =>
  (
    await prisma.document.create({
      data: {
        companyUid,
        editionUid,
        title,
        storageUid: `test/${randomUUID()}`,
        ...(extra.assignedUserUid !== undefined && { assignedUserUid: extra.assignedUserUid }),
        ...(extra.lockUserUid !== undefined && {
          isLock: true,
          lockUserUid: extra.lockUserUid,
          lockExpiresAt: new Date(Date.now() + (extra.lockOffsetMs ?? MINUTE_MS)),
        }),
      },
    })
  ).uid;

const grant = async (
  companyUid: string,
  userUid: string,
  role: DtpRole,
  scope: { titleUid?: string; editionUid?: string },
): Promise<void> => {
  await prisma.roleAssignment.create({ data: { companyUid, userUid, role, ...scope } });
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("WorkspaceService.getTree", () => {
  it("counts documents per edition and ignores expired locks", async () => {
    const companyUid = await createCompany();
    const editor = await createMember(companyUid, "Editor");
    const titleUid = await createTitle(companyUid);
    const draftUid = await createEdition(companyUid, titleUid, "Draft");
    const closedUid = await createEdition(companyUid, titleUid, "Closed", "PUBLISHED");
    await grant(companyUid, editor.uid, "EDITOR", { titleUid });
    await createDocument(companyUid, draftUid, "live", { lockUserUid: editor.uid });
    await createDocument(companyUid, draftUid, "stale", {
      lockUserUid: editor.uid,
      lockOffsetMs: -MINUTE_MS,
    });
    await createDocument(companyUid, draftUid, "mine", { assignedUserUid: editor.uid });
    await createDocument(companyUid, closedUid, "done", { assignedUserUid: editor.uid });

    const tree = await service.getTree(companyUid, editor);

    expect(tree.titles).toHaveLength(1);
    const draft = tree.titles[0]?.editions.find((edition) => edition.uid === draftUid);
    expect(draft).toMatchObject({ documentCount: 3, editingCount: 1, unassignedCount: 2 });
    expect(tree.editingDocumentCount).toBe(1);
    // The assignment in the published edition is no longer a to-do.
    expect(tree.myDocumentCount).toBe(1);
  });

  it("hides unassigned titles and exposes only the edition granted by an edition role", async () => {
    const companyUid = await createCompany();
    const viewer = await createMember(companyUid, "Viewer");
    const grantedTitle = await createTitle(companyUid);
    const hiddenTitle = await createTitle(companyUid);
    const grantedEdition = await createEdition(companyUid, grantedTitle, "Granted");
    await createEdition(companyUid, grantedTitle, "Sibling");
    await createEdition(companyUid, hiddenTitle, "Hidden");
    await grant(companyUid, viewer.uid, "VIEWER", { editionUid: grantedEdition });

    const tree = await service.getTree(companyUid, viewer);

    expect(tree.titles.map((title) => title.uid)).toEqual([grantedTitle]);
    expect(tree.titles[0]?.editions.map((edition) => edition.uid)).toEqual([grantedEdition]);
  });
});

describe("WorkspaceService.getEdition", () => {
  it("returns ordered book entries, resolved names, latest output and permissions", async () => {
    const companyUid = await createCompany();
    const editor = await createMember(companyUid, "이서연");
    const other = await createMember(companyUid, "박준호");
    const titleUid = await createTitle(companyUid);
    const editionUid = await createEdition(companyUid, titleUid, "1쇄");
    await grant(companyUid, editor.uid, "EDITOR", { titleUid });
    const first = await createDocument(companyUid, editionUid, "1장", {
      assignedUserUid: editor.uid,
      lockUserUid: other.uid,
    });
    const second = await createDocument(companyUid, editionUid, "2장", {
      lockUserUid: other.uid,
      lockOffsetMs: -MINUTE_MS,
    });
    const loose = await createDocument(companyUid, editionUid, "표지");
    const book = await prisma.book.create({
      data: {
        companyUid,
        editionUid,
        name: "본문",
        documents: {
          create: [
            { documentUid: first, sortOrder: 1, expectedPages: 20 },
            {
              documentUid: second,
              sortOrder: 0,
              cachedPageRange: { startPageLabel: "1", endPageLabel: "8", pageCount: 8 },
            },
          ],
        },
      },
    });
    const jobBase = { companyUid, editionUid, targetType: "DOCUMENT" as const, documentUid: loose };
    await prisma.outputJob.create({
      data: { ...jobBase, status: "FAILED", createdAt: new Date(Date.now() - MINUTE_MS) },
    });
    await prisma.outputJob.create({ data: { ...jobBase, status: "COMPLETED" } });

    const result = await service.getEdition(companyUid, editor, editionUid);

    expect(result.permissions).toEqual({ edit: true, editBlockedBy: null, forceUnlock: false });
    expect(result.books).toHaveLength(1);
    expect(result.books[0]).toMatchObject({ uid: book.uid, documentCount: 2, latestOutput: null });
    expect(result.books[0]?.entries.map((entry) => entry.documentUid)).toEqual([second, first]);
    expect(result.books[0]?.entries[0]?.pageRange?.pageCount).toBe(8);
    expect(result.books[0]?.entries[1]).toMatchObject({ expectedPages: 20, pageRange: null });
    const byUid = new Map(result.documents.map((doc) => [doc.uid, doc]));
    expect(byUid.get(first)).toMatchObject({
      assignedUserName: "이서연",
      isLock: true,
      lockUserName: "박준호",
    });
    expect(byUid.get(second)).toMatchObject({
      isLock: false,
      lockUserUid: null,
      lockUserName: null,
      lockExpiresAt: null,
    });
    expect(byUid.get(loose)?.latestOutput?.status).toBe("COMPLETED");
  });

  it("explains why editing is blocked by status or by role", async () => {
    const companyUid = await createCompany();
    const editor = await createMember(companyUid, "Editor");
    const approver = await createMember(companyUid, "Approver");
    const titleUid = await createTitle(companyUid);
    const review = await createEdition(companyUid, titleUid, "Review", "IN_REVIEW");
    const draft = await createEdition(companyUid, titleUid, "Draft");
    await grant(companyUid, editor.uid, "EDITOR", { titleUid });
    await grant(companyUid, approver.uid, "APPROVER", { titleUid });

    expect((await service.getEdition(companyUid, editor, review)).permissions).toEqual({
      edit: false,
      editBlockedBy: "STATUS",
      forceUnlock: false,
    });
    expect((await service.getEdition(companyUid, approver, draft)).permissions).toEqual({
      edit: false,
      editBlockedBy: "ROLE",
      forceUnlock: true,
    });
  });

  it("rejects callers without a role and callers of another company", async () => {
    const companyUid = await createCompany();
    const otherCompany = await createCompany();
    const stranger = await createMember(companyUid, "Stranger");
    const outsider = await createMember(otherCompany, "Outsider");
    const editionUid = await createEdition(companyUid, await createTitle(companyUid), "E");

    await expect(service.getEdition(companyUid, stranger, editionUid)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    await expect(service.getEdition(otherCompany, outsider, editionUid)).rejects.toMatchObject({
      status: 404,
      code: ErrorCode.NOT_FOUND,
    });
  });
});

describe("WorkspaceService.listDocuments", () => {
  it("filters mine, editing and search within viewable editions", async () => {
    const companyUid = await createCompany();
    const editor = await createMember(companyUid, "Editor");
    const titleUid = await createTitle(companyUid, "월간 산책");
    const editionUid = await createEdition(companyUid, titleUid, "1월호");
    const hiddenEdition = await createEdition(companyUid, await createTitle(companyUid), "Hidden");
    await grant(companyUid, editor.uid, "EDITOR", { titleUid });
    const mine = await createDocument(companyUid, editionUid, "Cover story", {
      assignedUserUid: editor.uid,
    });
    const live = await createDocument(companyUid, editionUid, "Interview", {
      lockUserUid: editor.uid,
    });
    await createDocument(companyUid, hiddenEdition, "Cover hidden", {
      assignedUserUid: editor.uid,
      lockUserUid: editor.uid,
    });
    const uids = async (view: "mine" | "editing" | "search", search?: string): Promise<string[]> =>
      (
        await service.listDocuments(companyUid, editor, {
          view,
          ...(search !== undefined && { search }),
        })
      ).items.map((row) => row.uid);

    expect(await uids("mine")).toEqual([mine]);
    expect(await uids("editing")).toEqual([live]);
    expect(await uids("search", "cover")).toEqual([mine]);
    const [row] = (await service.listDocuments(companyUid, editor, { view: "mine" })).items;
    expect(row).toMatchObject({ editionName: "1월호", titleUid, titleName: "월간 산책" });
  });

  it("requires a search term for the search view", () => {
    expect(workspaceDocumentQuerySchema.safeParse({ view: "search", search: " " }).success).toBe(false);
    expect(workspaceDocumentQuerySchema.safeParse({ view: "mine" }).success).toBe(true);
  });
});

describe("expired locks in document and book responses", () => {
  it("reports an expired lock as unlocked", async () => {
    const companyUid = await createCompany();
    const editor = await createMember(companyUid, "Editor");
    const titleUid = await createTitle(companyUid);
    const editionUid = await createEdition(companyUid, titleUid, "E");
    await grant(companyUid, editor.uid, "EDITOR", { titleUid });
    const docUid = await createDocument(companyUid, editionUid, "stale", {
      lockUserUid: editor.uid,
      lockOffsetMs: -MINUTE_MS,
    });
    const book = await prisma.book.create({
      data: {
        companyUid,
        editionUid,
        name: "B",
        documents: { create: [{ documentUid: docUid, sortOrder: 0 }] },
      },
    });

    const doc = await new DocumentService().getByUid(companyUid, editor, docUid);
    const detail = await new BookService().getByUid(companyUid, editor, book.uid);

    expect(doc).toMatchObject({ isLock: false, lockUserUid: null, lockExpiresAt: null });
    expect(detail.documents[0]).toMatchObject({ isLock: false, lockUserName: null });
  });
});
