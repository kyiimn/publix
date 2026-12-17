/**
 * Book spine width calculation and saddle-stitch page-count validation.
 *
 * Basis: design §6.2-3. Consumers: cover editing screen, book panel, and
 * book preflight (Phase D).
 */

export type BindingTypeValue = "PERFECT" | "SADDLE_STITCH" | "HARDCOVER";

export type SpineWidthInput = {
  /** resolveBookNumbering이 산출한 자동 빈 페이지 포함 총 물리 페이지 수. */
  totalPdfPages: number;
  /** 내지 1장(=2쪽) 두께 mm. 예: 미색 모조 80g ≈ 0.095 */
  paperThicknessMm: number;
  bindingType: BindingTypeValue;
  /** 양장 표지 보드 두께 mm 오프셋(선택). PERFECT/SADDLE_STITCH에서는 무시. */
  boardThicknessMm?: number;
};

/**
 * Calculate the recommended spine width in millimeters.
 *
 * Formula: `(totalPdfPages / 2) * paperThicknessMm`, plus `boardThicknessMm * 2`
 * when `bindingType === 'HARDCOVER'` (defaults to 0 when absent).
 *
 * @param input - Page count, paper thickness, binding type, and optional board thickness.
 * @returns Spine width in millimeters.
 * @throws This function does not throw; it only performs arithmetic.
 *
 * @example
 * ```ts
 * calcSpineWidthMm({ totalPdfPages: 300, paperThicknessMm: 0.095, bindingType: 'PERFECT' });
 * // → 14.25
 * ```
 */
export const calcSpineWidthMm = (input: SpineWidthInput): number => {
  const base = (input.totalPdfPages / 2) * input.paperThicknessMm;
  return input.bindingType === "HARDCOVER"
    ? base + (input.boardThicknessMm ?? 0) * 2
    : base;
};

/**
 * Check whether a saddle-stitch book's total page count is a multiple of 4.
 *
 * @param totalPdfPages - Total physical page count including auto blank pages.
 * @returns `true` when the count is divisible by 4.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * isSaddleStitchPageCountCompliant(304); // true
 * isSaddleStitchPageCountCompliant(303); // false
 * ```
 */
export const isSaddleStitchPageCountCompliant = (
  totalPdfPages: number,
): boolean => totalPdfPages % 4 === 0;
