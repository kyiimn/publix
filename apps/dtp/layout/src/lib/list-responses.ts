import type {
  ColorResponse,
  FontResponse,
  OutputPresetResponse,
  TitleResponse,
  UnitResponse,
} from '@publix/dtp-dto';

/**
 * List response shape for paginated or unpaginated title lists.
 *
 * @example
 * ```ts
 * const res: TitleListResponse = { items: [], total: 0 };
 * ```
 */
export type TitleListResponse = {
  items: TitleResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/**
 * List response shape for font lists.
 *
 * @example
 * ```ts
 * const res: FontListResponse = { items: [], total: 0 };
 * ```
 */
export type FontListResponse = {
  items: FontResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/**
 * List response shape for color lists.
 *
 * @example
 * ```ts
 * const res: ColorListResponse = { items: [], total: 0 };
 * ```
 */
export type ColorListResponse = {
  items: ColorResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/**
 * List response shape for output preset lists.
 *
 * @example
 * ```ts
 * const res: OutputPresetListResponse = { items: [], total: 0 };
 * ```
 */
export type OutputPresetListResponse = {
  items: OutputPresetResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/**
 * List response shape for company unit settings (single row per company).
 *
 * @example
 * ```ts
 * const res: UnitListResponse = { items: [], total: 0 };
 * ```
 */
export type UnitListResponse = {
  items: UnitResponse[];
  total: number;
};
