/**
 * Centralized error code registry and Korean message map.
 *
 * Single source of truth for machine-readable error codes (returned by the API
 * in `{ ok, message, code }` responses) and their user-facing Korean messages.
 *
 * The API server throws `HttpError(status, message, code)` where `code` is one
 * of the {@link ErrorCode} values. The UI clients import
 * {@link resolveErrorMessage} to translate the `code` (or a legacy English
 * `message` string from pre-code servers) into a localized Korean string.
 *
 * ## Resolution order
 *
 * `resolveErrorMessage` tries, in order:
 * 1. `code` → `ERROR_MESSAGES_KR[code]` (primary — machine-readable)
 * 2. `message` → `LEGACY_MESSAGE_MAP_KR[message]` (fallback for pre-code servers)
 * 3. HTTP `status` → `HTTP_STATUS_MESSAGES_KR[status]` (generic status fallback)
 * 4. The server `message` itself if it is already Korean (starts with 가-힣)
 * 5. The provided `fallback` string
 *
 * @example
 * ```typescript
 * import { resolveErrorMessage, type ErrorCode } from '@publix/core';
 *
 * // In a UI catch block:
 * catch (err) {
 *   if (err instanceof ApiError) {
 *     const msg = resolveErrorMessage(err.code, err.message, err.status);
 *     toast.error(msg);
 *   }
 * }
 * ```
 */

// ── Error code constants ────────────────────────────────────────────

/**
 * Machine-readable error codes used across the publix API.
 *
 * Each code travels over the wire in the `code` field of
 * `{ ok: false, message, code }` error envelopes. Clients map these to
 * localized strings via {@link ERROR_MESSAGES_KR}.
 *
 * Grouped by domain:
 * - **AUTH** — authentication & authorization
 * - **SCOPE** — request scope resolution (company/media context)
 * - **LAYOUT** — page & ad layout editing
 * - **PLAN** — daily/weekly plan management
 * - **LOCK** — optimistic locking conflicts
 * - **FILE** — storage file read errors
 * - **PRINT** — print-control (press/unpress) state
 * - **AI** — AI chat & model fetching
 * - **AGENT** — layout session agent (MCP) gateway & pairing
 * - **STORAGE** — storage endpoint errors
 * - **GENERIC** — cross-cutting codes (not-found, duplicate, validation, etc.)
 */
export const ErrorCode = {
  // AUTH
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  USER_DISABLED: 'USER_DISABLED',
  COMPANY_DISABLED: 'COMPANY_DISABLED',
  NO_ROLE: 'NO_ROLE',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  INVALID_TOKEN_PAYLOAD: 'INVALID_TOKEN_PAYLOAD',
  UNAUTHORIZED: 'UNAUTHORIZED',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  ADMIN_REQUIRED: 'ADMIN_REQUIRED',
  SESSION_REVOKED: 'SESSION_REVOKED',

  // SCOPE
  COMPANY_REQUIRED: 'COMPANY_REQUIRED',
  SCOPE_COMPANY_MISSING: 'SCOPE_COMPANY_MISSING',
  SCOPE_MEDIA_MISSING: 'SCOPE_MEDIA_MISSING',

  // LAYOUT
  DUPLICATE_PAGE_LAYOUT: 'DUPLICATE_PAGE_LAYOUT',
  PAGE_LAYOUT_LOCKED: 'PAGE_LAYOUT_LOCKED',
  PAGE_LAYOUT_NOT_LOCKED: 'PAGE_LAYOUT_NOT_LOCKED',
  DUPLICATE_AD_LAYOUT: 'DUPLICATE_AD_LAYOUT',
  AD_LAYOUT_LOCKED: 'AD_LAYOUT_LOCKED',
  AD_LAYOUT_NOT_LOCKED: 'AD_LAYOUT_NOT_LOCKED',

  // PLAN
  PUBLISH_NOT_FOUND: 'PUBLISH_NOT_FOUND',
  DAILY_PLAN_HAS_PRESSED_LAYOUT: 'DAILY_PLAN_HAS_PRESSED_LAYOUT',
  DAILY_PLAN_HAS_LOCKED_LAYOUT: 'DAILY_PLAN_HAS_LOCKED_LAYOUT',
  NO_PUBLISH_DATE: 'NO_PUBLISH_DATE',

  // LOCK
  LOCKED_BY_OTHER: 'LOCKED_BY_OTHER',
  ARTICLE_LOCKED: 'ARTICLE_LOCKED',
  IMAGE_LOCKED: 'IMAGE_LOCKED',
  AD_LOCKED: 'AD_LOCKED',

  // FILE
  LAYOUT_FILE_MISSING: 'LAYOUT_FILE_MISSING',
  AD_LAYOUT_FILE_MISSING: 'AD_LAYOUT_FILE_MISSING',
  HEADER_FILE_MISSING: 'HEADER_FILE_MISSING',
  TEMPLATE_FILE_MISSING: 'TEMPLATE_FILE_MISSING',

  // PRINT
  NOT_PRINTABLE: 'NOT_PRINTABLE',
  NOT_PRESSED: 'NOT_PRESSED',
  LOCKED: 'LOCKED',
  PRINTER_NOT_IN_USE: 'PRINTER_NOT_IN_USE',
  CUPS_SYNC_FAILED: 'CUPS_SYNC_FAILED',
  CUPS_DRIVERS_IN_USE: 'CUPS_DRIVERS_IN_USE',

  // AI
  AI_NOT_CONFIGURED: 'AI_NOT_CONFIGURED',
  AI_CONFIG_INCOMPLETE: 'AI_CONFIG_INCOMPLETE',
  AI_CHAT_FAILED: 'AI_CHAT_FAILED',
  AI_MODELS_FETCH_FAILED: 'AI_MODELS_FETCH_FAILED',
  AI_MODELS_URL_REQUIRED: 'AI_MODELS_URL_REQUIRED',

  // AGENT (layout session MCP gateway)
  SESSION_UNAVAILABLE: 'SESSION_UNAVAILABLE',
  SESSION_NOT_PAIRED: 'SESSION_NOT_PAIRED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  STALE_REVISION: 'STALE_REVISION',
  CLIENT_TIMEOUT: 'CLIENT_TIMEOUT',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  TEXT_FOCUSED: 'TEXT_FOCUSED',
  OP_NOT_ALLOWED: 'OP_NOT_ALLOWED',
  APPROVAL_REQUIRED: 'APPROVAL_REQUIRED',
  APPROVAL_REJECTED: 'APPROVAL_REJECTED',
  AGENT_SCOPE_MISMATCH: 'AGENT_SCOPE_MISMATCH',
  RATE_LIMITED: 'RATE_LIMITED',
  UNDO_NOT_OWNED: 'UNDO_NOT_OWNED',
  OP_INVALID: 'OP_INVALID',
  ROLE_REQUIRED: 'ROLE_REQUIRED',
  CONTENT_CONFLICT: 'CONTENT_CONFLICT',
  CONTENT_CONDITION_MISMATCH: 'CONTENT_CONDITION_MISMATCH',

  // STORAGE
  INVALID_STORAGE_TYPE: 'INVALID_STORAGE_TYPE',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // LIMIT
  MEDIA_LIMIT_EXCEEDED: 'MEDIA_LIMIT_EXCEEDED',
  USER_LIMIT_EXCEEDED: 'USER_LIMIT_EXCEEDED',
  PAGE_LIMIT_EXCEEDED: 'PAGE_LIMIT_EXCEEDED',
  STORAGE_LIMIT_EXCEEDED: 'STORAGE_LIMIT_EXCEEDED',
  MCP_DISABLED: 'MCP_DISABLED',
  MCP_LIMIT_EXCEEDED: 'MCP_LIMIT_EXCEEDED',

  // DTP (web DTP — books/magazines)
  SCOPE_MISMATCH: 'SCOPE_MISMATCH',
  ROLE_DENIED: 'ROLE_DENIED',
  EDITION_IMMUTABLE: 'EDITION_IMMUTABLE',
  EDITION_NOT_EDITABLE: 'EDITION_NOT_EDITABLE',
  EDITION_STATUS_CONFLICT: 'EDITION_STATUS_CONFLICT',
  FORK_SOURCE_INVALID: 'FORK_SOURCE_INVALID',
  ENTITY_IN_USE: 'ENTITY_IN_USE',
  DOCUMENT_LOCKED: 'DOCUMENT_LOCKED',
  DOCUMENT_TEMPLATE_LOCKED: 'DOCUMENT_TEMPLATE_LOCKED',
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  BOOK_BATCH_CONFLICT: 'BOOK_BATCH_CONFLICT',
  ASSET_IN_USE: 'ASSET_IN_USE',
  OUTPUT_JOB_NOT_CANCELABLE: 'OUTPUT_JOB_NOT_CANCELABLE',
  TITLE_LIMIT_EXCEEDED: 'TITLE_LIMIT_EXCEEDED',
  STORAGE_QUOTA_EXCEEDED: 'STORAGE_QUOTA_EXCEEDED',
  WORKER_TIMEOUT: 'WORKER_TIMEOUT',
  RENDER_FAILED: 'RENDER_FAILED',
  CONTENT_INVALID: 'CONTENT_INVALID',
  PRESET_OPTION_UNSUPPORTED: 'PRESET_OPTION_UNSUPPORTED',
  PRESET_OPTION_CONFLICT: 'PRESET_OPTION_CONFLICT',
  TEMPLATE_IN_USE: 'TEMPLATE_IN_USE',

  // GENERIC
  NOT_FOUND: 'NOT_FOUND',
  DUPLICATE: 'DUPLICATE',
  DB_ERROR: 'DB_ERROR',
  DEPT_SCOPE_MISMATCH: 'DEPT_SCOPE_MISMATCH',
  MEDIA_SCOPE_MISMATCH: 'MEDIA_SCOPE_MISMATCH',
  EDITION_SCOPE_MISMATCH: 'EDITION_SCOPE_MISMATCH',
  AD_REGION_SCOPE_MISMATCH: 'AD_REGION_SCOPE_MISMATCH',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  ROUTE_NOT_FOUND: 'ROUTE_NOT_FOUND',
  IP_NOT_DETECTED: 'IP_NOT_DETECTED',
  IP_NOT_ALLOWED: 'IP_NOT_ALLOWED',
} as const;

/**
 * Union type of all known error codes.
 *
 * Derived from {@link ErrorCode} via `as const` + `keyof typeof`.
 * Use this to type parameters that accept an error code string.
 */
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

// ── Korean message map ──────────────────────────────────────────────

/**
 * Korean user-facing messages indexed by {@link ErrorCode}.
 *
 * The map is `Readonly<Record<ErrorCode, string>>` so TypeScript enforces
 * exhaustiveness — adding a new code to {@link ErrorCode} without adding its
 * message here is a compile error.
 *
 * @example
 * ```typescript
 * import { ERROR_MESSAGES_KR, ErrorCode } from '@publix/core';
 *
 * const msg: string = ERROR_MESSAGES_KR[ErrorCode.INVALID_CREDENTIALS];
 * // → '아이디 또는 비밀번호가 올바르지 않습니다.'
 * ```
 */
export const ERROR_MESSAGES_KR: Readonly<Record<ErrorCode, string>> = {
  // AUTH
  [ErrorCode.INVALID_CREDENTIALS]: '아이디 또는 비밀번호가 올바르지 않습니다.',
  [ErrorCode.USER_DISABLED]: '비활성화된 계정입니다. 관리자에게 문의해주세요.',
  [ErrorCode.COMPANY_DISABLED]: '소속 회사가 비활성화되었습니다. 관리자에게 문의해주세요.',
  [ErrorCode.NO_ROLE]: '역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.',
  [ErrorCode.USER_NOT_FOUND]: '사용자를 찾을 수 없습니다. 다시 로그인해주세요.',
  [ErrorCode.TOKEN_EXPIRED]: '로그인이 만료되었습니다. 다시 로그인해주세요.',
  [ErrorCode.INVALID_TOKEN]: '인증이 유효하지 않습니다. 다시 로그인해주세요.',
  [ErrorCode.INVALID_TOKEN_PAYLOAD]: '인증 정보가 올바르지 않습니다. 다시 로그인해주세요.',
  [ErrorCode.UNAUTHORIZED]: '인증이 필요합니다. 다시 로그인해주세요.',
  [ErrorCode.AUTH_REQUIRED]: '인증이 필요합니다. 다시 로그인해주세요.',
  [ErrorCode.ADMIN_REQUIRED]: '접근 권한이 없습니다.',
  [ErrorCode.SESSION_REVOKED]: '다른 기기에서 로그인하여 현재 세션이 만료되었습니다. 다시 로그인해주세요.',

  // SCOPE
  [ErrorCode.COMPANY_REQUIRED]: '회사 정보가 필요합니다. 관리자에게 문의해주세요.',
  [ErrorCode.SCOPE_COMPANY_MISSING]: '요청 컨텍스트 오류가 발생했습니다. 잠시 후 다시 시도해주세요.',
  [ErrorCode.SCOPE_MEDIA_MISSING]: '요청 컨텍스트 오류가 발생했습니다. 잠시 후 다시 시도해주세요.',

  // LAYOUT
  [ErrorCode.DUPLICATE_PAGE_LAYOUT]: '이미 해당 판의 지면이 존재합니다.',
  [ErrorCode.PAGE_LAYOUT_LOCKED]: '다른 사용자가 편집 중인 지면입니다. 잠시 후 다시 시도하세요.',
  [ErrorCode.PAGE_LAYOUT_NOT_LOCKED]: '잠금 중이 아닌 지면입니다.',
  [ErrorCode.DUPLICATE_AD_LAYOUT]: '이미 해당 판·광고지역의 광고 지면이 존재합니다.',
  [ErrorCode.AD_LAYOUT_LOCKED]: '다른 사용자가 편집 중인 광고 지면입니다. 잠시 후 다시 시도하세요.',
  [ErrorCode.AD_LAYOUT_NOT_LOCKED]: '잠금 중이 아닌 광고 지면입니다.',

  // PLAN
  [ErrorCode.PUBLISH_NOT_FOUND]: '해당 매체·게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.',
  [ErrorCode.DAILY_PLAN_HAS_PRESSED_LAYOUT]: '강판된 지면이 있어 일일계획을 변경할 수 없습니다.',
  [ErrorCode.DAILY_PLAN_HAS_LOCKED_LAYOUT]: '편집 중인 지면이 있어 일일계획을 변경할 수 없습니다.',
  [ErrorCode.NO_PUBLISH_DATE]: '예정된 게재일이 없습니다. 매체의 게재요일 또는 휴일 설정을 확인하세요.',

  // LOCK
  [ErrorCode.LOCKED_BY_OTHER]: '잠근 사용자만 잠금 해제할 수 있습니다.',
  [ErrorCode.ARTICLE_LOCKED]: '다른 사용자가 편집 중인 기사입니다. 잠시 후 다시 시도하세요.',
  [ErrorCode.IMAGE_LOCKED]: '다른 사용자가 편집 중인 이미지입니다. 잠시 후 다시 시도하세요.',
  [ErrorCode.AD_LOCKED]: '다른 사용자가 편집 중인 광고입니다. 잠시 후 다시 시도하세요.',

  // FILE
  [ErrorCode.LAYOUT_FILE_MISSING]: '지면 파일을 읽을 수 없습니다. 관리자에게 문의해주세요.',
  [ErrorCode.AD_LAYOUT_FILE_MISSING]: '광고 지면 파일을 읽을 수 없습니다. 관리자에게 문의해주세요.',
  [ErrorCode.HEADER_FILE_MISSING]: '헤더 파일을 읽을 수 없습니다. 관리자에게 문의해주세요.',
  [ErrorCode.TEMPLATE_FILE_MISSING]: '템플릿 파일을 읽을 수 없습니다. 관리자에게 문의해주세요.',

  // PRINT
  [ErrorCode.NOT_PRINTABLE]: '출력 가능한 상태가 아닙니다.',
  [ErrorCode.NOT_PRESSED]: '강판 상태가 아닙니다.',
  [ErrorCode.LOCKED]: '편집 중인 항목은 강판해제할 수 없습니다.',
  [ErrorCode.PRINTER_NOT_IN_USE]: '프린터가 사용 중이 아닙니다.',
  [ErrorCode.CUPS_SYNC_FAILED]: 'CUPS 드라이버 동기화에 실패했습니다.',
  [ErrorCode.CUPS_DRIVERS_IN_USE]: '다른 곳에서 사용 중인 드라이버가 있어 동기화가 중단되었습니다.',

  // AI
  [ErrorCode.AI_NOT_CONFIGURED]: 'AI가 설정되어 있지 않거나 비활성화되어 있습니다.',
  [ErrorCode.AI_CONFIG_INCOMPLETE]: 'AI API 키 또는 모델이 설정되지 않았습니다.',
  [ErrorCode.AI_CHAT_FAILED]: 'AI 호출에 실패했습니다. 잠시 후 다시 시도해주세요.',
  [ErrorCode.AI_MODELS_FETCH_FAILED]: '모델 목록을 불러올 수 없습니다. 잠시 후 다시 시도해주세요.',
  [ErrorCode.AI_MODELS_URL_REQUIRED]: '사용자 정의 유형은 API URL이 필요합니다.',

  // AGENT (layout session MCP gateway)
  [ErrorCode.SESSION_UNAVAILABLE]: '편집 세션에 연결할 수 없습니다. 지면을 연 상태인지 확인해주세요.',
  [ErrorCode.SESSION_NOT_PAIRED]: '승인되지 않은 편집 세션입니다. 먼저 편집기에서 에이전트 접근을 승인해주세요.',
  [ErrorCode.SESSION_EXPIRED]: '편집 세션이 만료되었습니다. 다시 승인해주세요.',
  [ErrorCode.STALE_REVISION]: '다른 편집이 먼저 적용되어 다시 시도해주세요.',
  [ErrorCode.CLIENT_TIMEOUT]: '편집기 응답 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.',
  [ErrorCode.IDEMPOTENCY_CONFLICT]: '동일한 요청 식별자에 다른 내용이 전송되었습니다.',
  [ErrorCode.TEXT_FOCUSED]: '사용자가 편집 중인 텍스트입니다. 편집이 끝난 후 다시 시도해주세요.',
  [ErrorCode.OP_NOT_ALLOWED]: '허용되지 않은 편집 작업입니다.',
  [ErrorCode.APPROVAL_REQUIRED]: '사용자 승인이 필요한 작업입니다.',
  [ErrorCode.APPROVAL_REJECTED]: '사용자가 작업을 거절했습니다.',
  [ErrorCode.AGENT_SCOPE_MISMATCH]: '접근 권한이 없는 지면입니다.',
  [ErrorCode.RATE_LIMITED]: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.',
  [ErrorCode.UNDO_NOT_OWNED]: '최근 편집을 되돌릴 권한이 없습니다.',
  [ErrorCode.OP_INVALID]: '편집 작업이 올바르지 않습니다.',
  [ErrorCode.ROLE_REQUIRED]: '배치 대상 프레임에 역할이 지정되어 있지 않습니다.',
  [ErrorCode.CONTENT_CONFLICT]: '대상 프레임에 이미 다른 콘텐츠가 배치되어 있습니다.',
  [ErrorCode.CONTENT_CONDITION_MISMATCH]: '콘텐츠가 현재 지면 조건과 일치하지 않습니다.',

  // STORAGE
  [ErrorCode.INVALID_STORAGE_TYPE]: '지원하지 않는 저장소 타입입니다.',
  [ErrorCode.NOT_IMPLEMENTED]: '해당 기능은 지원되지 않습니다.',
  [ErrorCode.INTERNAL_ERROR]: '서버에 오류가 발생했습니다. 잠시 후 다시 시도해주세요.',

  // LIMIT
  [ErrorCode.MEDIA_LIMIT_EXCEEDED]: '생성할 수 있는 매체 수 한도를 초과했습니다.',
  [ErrorCode.USER_LIMIT_EXCEEDED]: '생성할 수 있는 사용자 수 한도를 초과했습니다.',
  [ErrorCode.PAGE_LIMIT_EXCEEDED]: '해당 게재일의 면 수 한도를 초과했습니다.',
  [ErrorCode.STORAGE_LIMIT_EXCEEDED]: '데이터 용량 한도를 초과했습니다.',
  [ErrorCode.MCP_DISABLED]: '이 업체는 AI 서비스 연결이 허용되지 않았습니다. 관리자에게 문의해주세요.',
  [ErrorCode.MCP_LIMIT_EXCEEDED]: 'MCP 연결 수 한도를 초과했습니다.',

  // DTP (web DTP — books/magazines)
  [ErrorCode.SCOPE_MISMATCH]: '요청한 자원이 소속 회사에 속하지 않습니다.',
  [ErrorCode.ROLE_DENIED]: '이 작업에 필요한 권한이 없습니다.',
  [ErrorCode.EDITION_IMMUTABLE]: '발행 완료/보관된 발행 단위는 변경할 수 없습니다.',
  [ErrorCode.EDITION_NOT_EDITABLE]: '현재 상태에서는 편집할 수 없습니다.',
  [ErrorCode.EDITION_STATUS_CONFLICT]: '허용되지 않는 상태 전이입니다.',
  [ErrorCode.FORK_SOURCE_INVALID]: '발행 완료/보관 상태의 발행 단위만 복제할 수 있습니다.',
  [ErrorCode.ENTITY_IN_USE]: '하위 리소스가 있어 삭제할 수 없습니다.',
  [ErrorCode.DOCUMENT_LOCKED]: '다른 사용자 또는 다른 탭에서 편집 중인 문서입니다.',
  [ErrorCode.DOCUMENT_TEMPLATE_LOCKED]: '다른 사용자 또는 다른 탭에서 편집 중인 문서 템플릿입니다.',
  [ErrorCode.VERSION_CONFLICT]: '문서가 이미 갱신되었습니다. 다시 불러오세요.',
  [ErrorCode.BOOK_BATCH_CONFLICT]: '일괄 저장 대상 문서 중 잠금·버전 충돌이 있습니다.',
  [ErrorCode.ASSET_IN_USE]: '문서에 배치되어 있는 자산은 삭제할 수 없습니다.',
  [ErrorCode.OUTPUT_JOB_NOT_CANCELABLE]: '현재 상태의 출력 작업은 취소할 수 없습니다.',
  [ErrorCode.TITLE_LIMIT_EXCEEDED]: '회사 출판물 생성 한도를 초과했습니다.',
  [ErrorCode.STORAGE_QUOTA_EXCEEDED]: '회사 저장 용량 한도를 초과했습니다.',
  [ErrorCode.WORKER_TIMEOUT]: '출력 작업이 응답하지 않아 실패 처리되었습니다.',
  [ErrorCode.RENDER_FAILED]: 'PDF 렌더링에 실패했습니다.',
  [ErrorCode.CONTENT_INVALID]: '문서 콘텐츠가 유효하지 않습니다.',
  [ErrorCode.PRESET_OPTION_UNSUPPORTED]: '이 출력 프리셋의 다음 옵션은 아직 지원하지 않습니다.',
  [ErrorCode.PRESET_OPTION_CONFLICT]: 'press PDF와 TIFF 출력은 동시에 활성화할 수 없습니다.',
  [ErrorCode.TEMPLATE_IN_USE]: '북 구성 템플릿에서 참조 중인 문서 템플릿은 삭제할 수 없습니다.',

  // GENERIC
  [ErrorCode.NOT_FOUND]: '대상을 찾을 수 없습니다.',
  [ErrorCode.DUPLICATE]: '이미 존재하는 값입니다.',
  [ErrorCode.DB_ERROR]: '데이터베이스 오류가 발생했습니다. 잠시 후 다시 시도해주세요.',
  [ErrorCode.DEPT_SCOPE_MISMATCH]: '소속 업체의 부서가 아닙니다.',
  [ErrorCode.MEDIA_SCOPE_MISMATCH]: '소속 업체의 매체가 아닙니다.',
  [ErrorCode.EDITION_SCOPE_MISMATCH]: '소속 업체의 판이 아닙니다.',
  [ErrorCode.AD_REGION_SCOPE_MISMATCH]: '소속 업체의 광고 지역이 아닙니다.',
  [ErrorCode.VALIDATION_ERROR]: '입력값을 확인해주세요.',
  [ErrorCode.ROUTE_NOT_FOUND]: '요청한 페이지를 찾을 수 없습니다.',
  [ErrorCode.IP_NOT_DETECTED]: '클라이언트 IP를 확인할 수 없습니다.',
  [ErrorCode.IP_NOT_ALLOWED]: '허용되지 않은 IP 주소입니다.',
};

// ── Legacy English message → Korean map (fallback) ───────────────────

/**
 * Maps legacy English `message` strings (from pre-code API versions) to
 * Korean display strings.
 *
 * This is a backward-compatibility fallback for servers that return an error
 * envelope without the `code` field. Modern servers always send `code`, so
 * this map is only consulted when `code` is missing or unknown.
 *
 * @example
 * ```typescript
 * import { LEGACY_MESSAGE_MAP_KR } from '@publix/core';
 *
 * const kr = LEGACY_MESSAGE_MAP_KR['Invalid credentials'];
 * // → '아이디 또는 비밀번호가 올바르지 않습니다.'
 * ```
 */
export const LEGACY_MESSAGE_MAP_KR: Readonly<Record<string, string>> = {
  // Auth — English messages from auth.service.ts
  'Invalid credentials': '아이디 또는 비밀번호가 올바르지 않습니다.',
  'User account is disabled': '비활성화된 계정입니다. 관리자에게 문의해주세요.',
  'Company account is disabled': '소속 회사가 비활성화되었습니다. 관리자에게 문의해주세요.',
  'User has no role assigned': '역할이 배정되지 않은 계정입니다. 관리자에게 문의해주세요.',
  'User not found': '사용자를 찾을 수 없습니다. 다시 로그인해주세요.',
  'Invalid or expired refresh token': '로그인이 만료되었습니다. 다시 로그인해주세요.',
  'Invalid refresh token': '로그인이 만료되었습니다. 다시 로그인해주세요.',
  'Invalid or expired token': '로그인이 만료되었습니다. 다시 로그인해주세요.',
  'Invalid token payload': '인증 정보가 올바르지 않습니다. 다시 로그인해주세요.',
  'Refresh token required': '로그인이 필요합니다. 다시 로그인해주세요.',
  Unauthorized: '인증이 필요합니다. 다시 로그인해주세요.',
  'Authentication required': '인증이 필요합니다. 다시 로그인해주세요.',
};

// ── HTTP status → Korean fallback map ────────────────────────────────

/**
 * Generic Korean messages keyed by HTTP status code.
 *
 * Used when neither `code` nor `message` matches a known value — the last
 * resort before the generic fallback string.
 *
 * @example
 * ```typescript
 * import { HTTP_STATUS_MESSAGES_KR } from '@publix/core';
 *
 * const msg = HTTP_STATUS_MESSAGES_KR[500];
 * // → '서버에 오류가 발생했습니다. 잠시 후 다시 시도해주세요.'
 * ```
 */
export const HTTP_STATUS_MESSAGES_KR: Readonly<Record<number, string>> = {
  400: '잘못된 요청입니다. 입력값을 확인해주세요.',
  401: '인증이 필요합니다. 다시 로그인해주세요.',
  403: '접근 권한이 없습니다.',
  404: '요청한 리소스를 찾을 수 없습니다.',
  409: '요청이 충돌했습니다. 잠시 후 다시 시도하세요.',
  422: '입력값을 확인해주세요.',
  500: '서버에 오류가 발생했습니다. 잠시 후 다시 시도해주세요.',
  502: '서버가 현재 사용할 수 없습니다. 잠시 후 다시 시도해주세요.',
  503: '서버가 현재 사용할 수 없습니다. 잠시 후 다시 시도해주세요.',
  504: '서버가 현재 사용할 수 없습니다. 잠시 후 다시 시도해주세요.',
};

// ── Resolution helper ────────────────────────────────────────────────

/**
 * Resolve an API error to a user-facing Korean message.
 *
 * Resolution order:
 * 1. `code` matches a key in {@link ERROR_MESSAGES_KR} → return that message.
 * 2. `message` matches a key in {@link LEGACY_MESSAGE_MAP_KR} → return that message.
 * 3. `status` matches a key in {@link HTTP_STATUS_MESSAGES_KR} → return that message.
 * 4. `message` starts with a Korean character (가-힣) → return `message` as-is.
 * 5. Return `fallback`.
 *
 * @param code   - Machine-readable error code from the API (may be `undefined`).
 * @param message - Human-readable error message from the API (may be `undefined`).
 * @param status - HTTP status code (may be `undefined`).
 * @param fallback - Default message when no resolution succeeds. Defaults to a generic Korean string.
 * @returns Resolved Korean message string.
 *
 * @example
 * ```typescript
 * import { resolveErrorMessage } from '@publix/core';
 *
 * // Code-based resolution (modern server)
 * resolveErrorMessage('INVALID_CREDENTIALS', 'Invalid credentials', 401);
 * // → '아이디 또는 비밀번호가 올바르지 않습니다.'
 *
 * // Legacy message-based resolution (pre-code server)
 * resolveErrorMessage(undefined, 'User account is disabled', 401);
 * // → '비활성화된 계정입니다. 관리자에게 문의해주세요.'
 *
 * // HTTP status fallback (unknown code + unknown message)
 * resolveErrorMessage(undefined, 'Something went wrong', 500);
 * // → '서버에 오류가 발생했습니다. 잠시 후 다시 시도해주세요.'
 * ```
 */
export const resolveErrorMessage = (
  code: string | undefined,
  message: string | undefined,
  status: number | undefined,
  fallback = '요청을 처리할 수 없습니다. 잠시 후 다시 시도하세요.',
): string => {
  // 1. Code-based resolution
  if (code !== undefined) {
    const byCode = ERROR_MESSAGES_KR[code as ErrorCode];
    if (byCode !== undefined) return byCode;
  }

  // 2. Legacy message-based resolution
  if (message !== undefined) {
    const byLegacy = LEGACY_MESSAGE_MAP_KR[message];
    if (byLegacy !== undefined) return byLegacy;
  }

  // 3. HTTP status-based resolution
  if (status !== undefined) {
    const byStatus = HTTP_STATUS_MESSAGES_KR[status];
    if (byStatus !== undefined) return byStatus;
  }

  // 4. Korean message passthrough
  if (message !== undefined && /^[가-힣]/.test(message)) {
    return message;
  }

  // 5. Generic fallback
  return fallback;
};