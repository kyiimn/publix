import { z } from "zod";

/** Cross-edition document views of the publication workspace. */
export const WORKSPACE_DOCUMENT_VIEW = ["mine", "editing", "search"] as const;

/** Maximum number of rows returned by a cross-edition document view. */
export const WORKSPACE_DOCUMENT_LIMIT = 100;

/**
 * Query schema for GET /workspace/documents.
 * `search` is required (non-empty) only for the `search` view.
 */
export const workspaceDocumentQuerySchema = z
  .object({
    view: z.enum(WORKSPACE_DOCUMENT_VIEW),
    search: z.string().trim().max(200).optional(),
  })
  .refine((query) => query.view !== "search" || (query.search ?? "") !== "", {
    message: "검색 보기에는 search 값이 필요합니다.",
    path: ["search"],
  });

export type WorkspaceDocumentView = (typeof WORKSPACE_DOCUMENT_VIEW)[number];
export type WorkspaceDocumentQuery = z.infer<typeof workspaceDocumentQuerySchema>;
