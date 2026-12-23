import { Prisma, prisma } from "@publix/dtp-db";
import {
  WORKSPACE_DOCUMENT_LIMIT,
  canPerformEditionAction,
  isEditionEditable,
  type BookCachedPageRangeDto,
  type EditionStatus,
  type WorkspaceDocumentListResponse,
  type WorkspaceDocumentQuery,
  type WorkspaceDocumentResponse,
  type WorkspaceEditionResponse,
  type WorkspaceOutputSummary,
  type WorkspaceTreeResponse,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import {
  assertEditionAction,
  listAssignedTitleUids,
  listViewableEditionUids,
} from "@/lib/edition-guard";
import { formatBookSummary } from "@/modules/book/book.service";
import { formatDocument } from "@/modules/document/document.service";
import { formatEdition } from "@/modules/edition/edition.service";
import { formatTitle } from "@/modules/title/title.service";

const CLOSED_EDITION_STATUS: EditionStatus[] = ["PUBLISHED", "ARCHIVED"];

const NAME_SELECT = { select: { name: true } } as const;

const DOCUMENT_INCLUDE = {
  assignedUser: NAME_SELECT,
  lockUser: NAME_SELECT,
  updatedUser: NAME_SELECT,
} as const;

type DocumentWithUsers = Prisma.DocumentGetPayload<{ include: typeof DOCUMENT_INCLUDE }>;

type OutputSummaryRow = {
  bookUid: string | null;
  documentUid: string | null;
  status: WorkspaceOutputSummary["status"];
  targetType: WorkspaceOutputSummary["targetType"];
  progress: number;
  createdAt: Date;
};

const buildLiveLockWhere = (now: Date): Prisma.DocumentWhereInput => ({
  isLock: true,
  lockExpiresAt: { gt: now },
});

const buildMineWhere = (user: AuthUserEntity): Prisma.DocumentWhereInput => ({
  assignedUserUid: user.uid,
  edition: { status: { notIn: CLOSED_EDITION_STATUS } },
});

const formatOutput = (row: OutputSummaryRow): WorkspaceOutputSummary => ({
  status: row.status,
  targetType: row.targetType,
  progress: row.progress,
  createdAt: row.createdAt.toISOString(),
});

const formatWorkspaceDocument = (
  doc: DocumentWithUsers,
  latestOutput: WorkspaceOutputSummary | null,
): WorkspaceDocumentResponse => {
  const base = formatDocument(doc);
  return {
    ...base,
    assignedUserName: doc.assignedUser?.name ?? null,
    lockUserName: base.isLock ? doc.lockUser?.name ?? null : null,
    updatedUserName: doc.updatedUser?.name ?? null,
    latestOutput,
  };
};

/**
 * Loads the newest output job per book/document target.
 *
 * @param where - Company-scoped output job filter.
 * @returns Latest job summaries keyed by book UID or document UID.
 * @throws Propagates Prisma errors.
 */
const loadLatestOutputs = async (
  where: Prisma.OutputJobWhereInput,
): Promise<Map<string, WorkspaceOutputSummary>> => {
  const rows = await prisma.outputJob.findMany({
    where,
    orderBy: { createdAt: "desc" },
    distinct: ["bookUid", "documentUid"],
    select: {
      bookUid: true,
      documentUid: true,
      status: true,
      targetType: true,
      progress: true,
      createdAt: true,
    },
  });
  const latest = new Map<string, WorkspaceOutputSummary>();
  for (const row of rows) {
    const targetUid = row.bookUid ?? row.documentUid;
    if (targetUid !== null && !latest.has(targetUid)) latest.set(targetUid, formatOutput(row));
  }
  return latest;
};

/** Read models backing the publisher's publication workspace dialog. */
export class WorkspaceService {
  /**
   * Lists viewable titles and editions with document counters.
   *
   * Titles come from title/company roles plus the parents of editions reachable
   * only through an edition-scoped role.
   */
  getTree = async (companyUid: string, user: AuthUserEntity): Promise<WorkspaceTreeResponse> => {
    const [assignedTitleUids, editionUids] = await Promise.all([
      listAssignedTitleUids(companyUid, user),
      listViewableEditionUids(companyUid, user),
    ]);
    const scope: Prisma.DocumentWhereInput = { companyUid, editionUid: { in: editionUids } };
    const liveLock = buildLiveLockWhere(new Date());
    const [titles, totals, editing, unassigned, myDocumentCount] = await Promise.all([
      prisma.title.findMany({
        where: {
          companyUid,
          OR: [
            { uid: { in: assignedTitleUids } },
            { editions: { some: { uid: { in: editionUids } } } },
          ],
        },
        include: {
          editions: { where: { uid: { in: editionUids } }, orderBy: { createdAt: "desc" } },
        },
        orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
      }),
      prisma.document.groupBy({ by: ["editionUid"], where: scope, _count: true }),
      prisma.document.groupBy({
        by: ["editionUid"],
        where: { ...scope, ...liveLock },
        _count: true,
      }),
      prisma.document.groupBy({
        by: ["editionUid"],
        where: { ...scope, assignedUserUid: null },
        _count: true,
      }),
      prisma.document.count({ where: { ...scope, ...buildMineWhere(user) } }),
    ]);
    const toCounts = (rows: { editionUid: string; _count: number }[]): Map<string, number> =>
      new Map(rows.map((row) => [row.editionUid, row._count]));
    const totalByEdition = toCounts(totals);
    const editingByEdition = toCounts(editing);
    const unassignedByEdition = toCounts(unassigned);

    return {
      titles: titles.map((title) => ({
        ...formatTitle(title),
        editions: title.editions.map((edition) => ({
          ...formatEdition(edition),
          documentCount: totalByEdition.get(edition.uid) ?? 0,
          editingCount: editingByEdition.get(edition.uid) ?? 0,
          unassignedCount: unassignedByEdition.get(edition.uid) ?? 0,
        })),
      })),
      myDocumentCount,
      editingDocumentCount: editing.reduce((sum, row) => sum + row._count, 0),
    };
  };

  /** Loads one edition with its ordered books, documents and the caller's permissions. */
  getEdition = async (
    companyUid: string,
    user: AuthUserEntity,
    uid: string,
  ): Promise<WorkspaceEditionResponse> => {
    const { edition, roles } = await assertEditionAction(user, uid, "VIEW");
    const scope = { companyUid, editionUid: uid };
    const [books, documents, outputs] = await Promise.all([
      prisma.book.findMany({
        where: scope,
        include: {
          documents: { orderBy: { sortOrder: "asc" } },
          sourceComposition: NAME_SELECT,
          _count: { select: { documents: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.document.findMany({
        where: scope,
        include: DOCUMENT_INCLUDE,
        orderBy: { createdAt: "asc" },
      }),
      loadLatestOutputs(scope),
    ]);
    const status: EditionStatus = edition.status;
    const roleList = [...roles];
    const edit = roleList.some((role) => canPerformEditionAction(role, "EDIT", status));

    return {
      edition: formatEdition(edition),
      permissions: {
        edit,
        editBlockedBy: edit ? null : isEditionEditable(status) ? "ROLE" : "STATUS",
        forceUnlock: roleList.some((role) =>
          canPerformEditionAction(role, "FORCE_UNLOCK", status),
        ),
      },
      books: books.map((book) => ({
        ...formatBookSummary(book),
        sourceCompositionName: book.sourceComposition?.name ?? null,
        latestOutput: outputs.get(book.uid) ?? null,
        entries: book.documents.map((entry) => ({
          uid: entry.uid,
          documentUid: entry.documentUid,
          sourceSlotUid: entry.sourceSlotUid,
          sortOrder: entry.sortOrder,
          expectedPages: entry.expectedPages,
          pageRange: entry.cachedPageRange as unknown as BookCachedPageRangeDto | null,
        })),
      })),
      documents: documents.map((doc) =>
        formatWorkspaceDocument(doc, outputs.get(doc.uid) ?? null),
      ),
    };
  };

  /** Lists documents across viewable editions for the "mine", "editing" and "search" views. */
  listDocuments = async (
    companyUid: string,
    user: AuthUserEntity,
    query: WorkspaceDocumentQuery,
  ): Promise<WorkspaceDocumentListResponse> => {
    const editionUids = await listViewableEditionUids(companyUid, user);
    const viewWhere: Prisma.DocumentWhereInput =
      query.view === "mine"
        ? buildMineWhere(user)
        : query.view === "editing"
          ? buildLiveLockWhere(new Date())
          : { title: { contains: query.search ?? "", mode: "insensitive" } };
    const where: Prisma.DocumentWhereInput = {
      companyUid,
      editionUid: { in: editionUids },
      ...viewWhere,
    };
    const [rows, total] = await Promise.all([
      prisma.document.findMany({
        where,
        include: {
          ...DOCUMENT_INCLUDE,
          edition: { select: { name: true, titleUid: true, title: NAME_SELECT } },
        },
        orderBy: { updatedAt: "desc" },
        take: WORKSPACE_DOCUMENT_LIMIT,
      }),
      prisma.document.count({ where }),
    ]);
    const outputs = await loadLatestOutputs({
      companyUid,
      documentUid: { in: rows.map((row) => row.uid) },
    });
    return {
      items: rows.map((row) => ({
        ...formatWorkspaceDocument(row, outputs.get(row.uid) ?? null),
        editionName: row.edition.name,
        titleUid: row.edition.titleUid,
        titleName: row.edition.title.name,
      })),
      total,
    };
  };
}
