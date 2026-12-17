import { z } from "zod";

/** Publication type of a title. */
export const PUBLICATION_TYPE = ["BOOK", "MAGAZINE"] as const;

/** Publication type of a title. */
export type PublicationType = (typeof PUBLICATION_TYPE)[number];

/** Zod schema for {@link PublicationType}. */
export const publicationTypeSchema = z.enum(PUBLICATION_TYPE);
