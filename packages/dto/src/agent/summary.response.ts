/**
 * Layout session document summary — the small, continuously maintained index the
 * server caches (D-3). Frames are patched incrementally from EditManager
 * events instead of re-serializing the whole document.
 */

/** Summary of a single frame. */
export type FrameSummary = {
  id: string;
  /** Frame element kind, e.g. `"text-frame"`, `"image-frame"`, `"table-frame"`, `"line"`. */
  type: string;
  /** Frame role, e.g. `"group-article"`, `"header"`, `"ad"`. Empty when unset. */
  role: string;
  /**
   * Placement mode. `static` frames report `x`/`w` in column units and `h` in
   * line units; `absolute` frames report millimetres. Omitted when unset
   * (defaults to `static`).
   */
  position?: "static" | "absolute";
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  lock: boolean;
  /** Text preview, truncated to the configured maximum length (D-14). */
  preview?: string;
};

/** Summary of a single page and its top-level frames. */
export type PageSummary = {
  id: string;
  pageNumber: number;
  w: number;
  h: number;
  frames: FrameSummary[];
};

/** Whole-document summary sent in the `hello` frame and cached per session. */
export type DocumentSummary = {
  pages: PageSummary[];
};

/** Result of `layout.session.info`. */
export type LayoutSessionInfo = {
  layoutUid: string;
  revision: number;
  pageCount: number;
  activePage: string | null;
  mode: string;
  lockUserUid: string | null;
  lockUserName: string | null;
};

/** Candidate returned by `layout.layouts.list` (D-19). */
export type LockedLayoutCandidate = {
  layoutUid: string;
  version: number;
  status: string;
  planName: string;
  pubDate: string;
  mediaUid: string;
  mediaName: string;
  editionName: string;
  lockedAt: string;
};
