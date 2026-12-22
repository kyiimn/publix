export type ReorderDoc = {
  documentUid: string;
  sourceSlotUid: string | null;
  sortOrder: number;
};

export type ReorderSlot = {
  uid: string;
  sortOrder: number;
};

export type TemplateReorderResult = {
  orderedDocUids: string[];
  matchedCount: number;
  unmatchedCount: number;
  unchanged: boolean;
};

/**
 * Computes the explicit book document order implied by a book composition template.
 *
 * Rules:
 * - Slots are sorted by `sortOrder` ascending regardless of input order.
 * - Documents matched to each slot (`sourceSlotUid === slot.uid`) are placed in slot order.
 * - If more than one document matches a slot, they keep their existing `sortOrder` order.
 * - Unmatched documents (manual additions, deleted slots, legacy `null` sources) keep
 *   their relative order and are appended after all matched documents.
 * - `unchanged` is true when the resulting order equals the current `sortOrder` order.
 *
 * @param documents - Current book document entries.
 * @param slots - Book composition template slots.
 * @returns Ordered document UIDs, matched/unmatched counts, and an unchanged flag.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * computeTemplateReorder(
 *   [{ documentUid: 'd2', sourceSlotUid: 's2', sortOrder: 1 },
 *    { documentUid: 'd1', sourceSlotUid: 's1', sortOrder: 0 }],
 *   [{ uid: 's2', sortOrder: 0 }, { uid: 's1', sortOrder: 1 }],
 * );
 * // { orderedDocUids: ['d2', 'd1'], matchedCount: 2, unmatchedCount: 0, unchanged: false }
 * ```
 */
export const computeTemplateReorder = (
  documents: readonly ReorderDoc[],
  slots: readonly ReorderSlot[],
): TemplateReorderResult => {
  const sortedDocs = [...documents].sort((left, right) => left.sortOrder - right.sortOrder);
  const sortedSlots = [...slots].sort((left, right) => left.sortOrder - right.sortOrder);
  const placed = new Set<string>();
  const orderedDocUids: string[] = [];

  for (const slot of sortedSlots) {
    const matched = sortedDocs.filter(
      (doc) => doc.sourceSlotUid === slot.uid && !placed.has(doc.documentUid),
    );
    for (const doc of matched) {
      placed.add(doc.documentUid);
      orderedDocUids.push(doc.documentUid);
    }
  }

  for (const doc of sortedDocs) {
    if (!placed.has(doc.documentUid)) {
      orderedDocUids.push(doc.documentUid);
    }
  }

  const matchedCount = placed.size;
  const unmatchedCount = sortedDocs.length - matchedCount;
  const unchanged =
    orderedDocUids.length === sortedDocs.length &&
    orderedDocUids.every((uid, index) => uid === sortedDocs[index]?.documentUid);

  return { orderedDocUids, matchedCount, unmatchedCount, unchanged };
};
