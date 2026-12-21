import { randomUUID } from 'node:crypto';
import { login as loginForToken } from '../../lib/api';
import { DEFAULT_E2E_PASSWORD } from './env';
import type {
  AssetDto,
  AssetPlacementDto,
  AssetVersionDto,
  BookDocumentDto,
  BookDto,
  ColorDto,
  CompanyDto,
  DeptDto,
  DocumentContentDto,
  DocumentDto,
  EditionDto,
  EffectiveColorDto,
  FontDto,
  OutputJobCreatedDto,
  OutputJobDto,
  ResourceBundleDto,
  RoleAssignmentDto,
  TitleDto,
  UserDto,
} from './types';

const BIGINT_TAG = '__bigint__';
const BIGINT_PATTERN = /^-?\d+$/;

const reviveBigints = (_key: string, value: unknown): unknown => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== BIGINT_TAG) return value;
  const raw = record[BIGINT_TAG];
  return typeof raw === 'string' && BIGINT_PATTERN.test(raw) ? BigInt(raw) : value;
};

const replaceBigints = (_key: string, value: unknown): unknown =>
  typeof value === 'bigint' ? { [BIGINT_TAG]: value.toString() } : value;

/**
 * Serializes a value to JSON, encoding `bigint` fields with the `__bigint__` tag.
 *
 * @param value - Value to serialize.
 * @returns JSON text understood by `bigintJsonMiddleware`.
 * @throws {Error} When the value cannot be serialized to JSON.
 *
 * @example
 * ```ts
 * serializeJson({ storageBytes: 10000000000n });
 * ```
 */
export const serializeJson = (value: unknown): string =>
  JSON.stringify(value, replaceBigints);

/**
 * Parses JSON text, restoring `{ "__bigint__": "<digits>" }` into `bigint`.
 *
 * @param text - Raw JSON text.
 * @returns Parsed value with bigint fields restored.
 * @throws {SyntaxError} When the text is not valid JSON.
 *
 * @example
 * ```ts
 * parseJson('{"bytes":{"__bigint__":"123"}}');
 * ```
 */
export const parseJson = (text: string): unknown => JSON.parse(text, reviveBigints) as unknown;

export type ApiResponse = {
  status: number;
  headers: Headers;
  text: string;
  body: unknown;
  buffer: Buffer;
};

export type RequestOptions = {
  method?: string;
  token?: string;
  body?: unknown;
  form?: FormData;
  headers?: Record<string, string>;
  redirect?: RequestRedirect;
};

/**
 * Sends one raw HTTP request and returns status, headers, parsed JSON and bytes.
 *
 * @param baseUrl - API origin.
 * @param path - Path beginning with `/`.
 * @param options - Method, auth token, JSON/form body and headers.
 * @returns Raw response wrapper with bigint-aware JSON parsing.
 * @throws {Error} On network failures or unsupported body types.
 *
 * @example
 * ```ts
 * const res = await request(apiUrl, "/auth/me", { token });
 * ```
 */
export const request = async (
  baseUrl: string,
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse> => {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token !== undefined) {
    headers['cookie'] = `access_token=${options.token}`;
  }
  let body: BodyInit | undefined;
  if (options.form !== undefined) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers['content-type'] = headers['content-type'] ?? 'application/json';
    body = typeof options.body === 'string' ? options.body : serializeJson(options.body);
  }
  const target = path.startsWith('http') ? path : `${baseUrl}${path}`;
  const response = await fetch(target, {
    method: options.method ?? 'GET',
    headers,
    ...(body !== undefined ? { body } : {}),
    ...(options.redirect !== undefined ? { redirect: options.redirect } : {}),
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  const text = buffer.toString('utf8');
  let parsed: unknown;
  const contentType = response.headers.get('content-type') ?? '';
  if (text.length > 0 && contentType.includes('json')) {
    try {
      parsed = parseJson(text);
    } catch {
      parsed = undefined;
    }
  }
  return { status: response.status, headers: response.headers, text, body: parsed, buffer };
};

/**
 * Asserts a success envelope (`{ ok: true, data }`) and returns `data`.
 *
 * @param response - Raw API response.
 * @param label - Operation label for error context.
 * @returns Unwrapped `data` payload.
 * @throws {Error} When the status is not 2xx or the envelope is malformed.
 *
 * @example
 * ```ts
 * const company = expectOk<CompanyDto>(await request(...), "create company");
 * ```
 */
export const expectOk = <T>(response: ApiResponse, label: string): T => {
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${label} failed (${response.status}): ${response.text}`);
  }
  const body = response.body as { ok?: boolean; data?: T } | undefined;
  if (body === undefined || body.ok !== true || !('data' in body)) {
    throw new Error(`${label} returned no data envelope: ${response.text}`);
  }
  return body.data as T;
};

/**
 * Asserts a 204 (or other specified) empty response.
 *
 * @param response - Raw API response.
 * @param label - Operation label for error context.
 * @param expectedStatus - Expected status code (default 204).
 * @returns Nothing.
 * @throws {Error} When the status does not match.
 *
 * @example
 * ```ts
 * expectNoContent(await request(apiUrl, "/system/companies/x", { method: "DELETE" }), "delete");
 * ```
 */
export const expectNoContent = (
  response: ApiResponse,
  label: string,
  expectedStatus = 204,
): void => {
  if (response.status !== expectedStatus) {
    throw new Error(`${label} expected ${expectedStatus}, got ${response.status}: ${response.text}`);
  }
};

/**
 * Asserts an error envelope status/code pair.
 *
 * @param response - Raw API response.
 * @param expectedStatus - Expected HTTP status.
 * @param expectedCode - Optional expected `code` field.
 * @returns The parsed error body.
 * @throws {Error} When the status or code differs.
 *
 * @example
 * ```ts
 * expectError(await putContent(...), 409, "EDITION_IMMUTABLE");
 * ```
 */
export const expectError = (
  response: ApiResponse,
  expectedStatus: number,
  expectedCode?: string,
): { ok?: boolean; message?: string; code?: string; errors?: Record<string, string[]> } => {
  const body = response.body as
    | { ok?: boolean; message?: string; code?: string; errors?: Record<string, string[]> }
    | undefined;
  if (response.status !== expectedStatus) {
    throw new Error(
      `expected HTTP ${expectedStatus}, got ${response.status}: ${response.text}`,
    );
  }
  if (expectedCode !== undefined && body?.code !== expectedCode) {
    throw new Error(
      `expected code ${expectedCode}, got ${String(body?.code)}: ${response.text}`,
    );
  }
  return body ?? {};
};

// ── Auth / bootstrap ────────────────────────────────────────────────────────

export type BootstrapResult = {
  company: CompanyDto;
  admin: UserDto;
  adminToken: string;
  loginId: string;
  password: string;
  unique: string;
};

/**
 * Creates an isolated company + ADMIN account through the IP-whitelisted
 * `/system` bootstrap API and logs the admin in.
 *
 * @param apiUrl - DTP API origin.
 * @param label - Human-readable label prefix for the company.
 * @param overrides - Optional company limit overrides.
 * @returns Company, admin user, and session token.
 * @throws {Error} When any bootstrap request fails.
 *
 * @example
 * ```ts
 * const ctx = await bootstrapCompanyAndAdmin(apiUrl, "Workflow E2E");
 * ```
 */
export const bootstrapCompanyAndAdmin = async (
  apiUrl: string,
  label: string,
  overrides: {
    maxTitles?: number;
    maxUsers?: number;
    maxConcurrentOutputs?: number;
    mcpLimit?: number;
    storageBytes?: bigint;
  } = {},
): Promise<BootstrapResult> => {
  const unique = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const company = expectOk<CompanyDto>(
    await request(apiUrl, '/system/companies', {
      method: 'POST',
      body: {
        name: `${label} ${unique}`,
        maxTitles: overrides.maxTitles ?? 100,
        maxUsers: overrides.maxUsers ?? 100,
        storageBytes: overrides.storageBytes ?? 100_000_000_000n,
        maxConcurrentOutputs: overrides.maxConcurrentOutputs ?? 4,
        mcpLimit: overrides.mcpLimit ?? 0,
      },
    }),
    'create company',
  );
  const loginId = `dtp-e2e-${unique}`;
  const admin = expectOk<UserDto>(
    await request(apiUrl, `/system/companies/${company.uid}/users`, {
      method: 'POST',
      body: {
        loginId,
        password: DEFAULT_E2E_PASSWORD,
        name: `${label} Admin`,
        companyRole: 'ADMIN',
      },
    }),
    'create admin user',
  );
  const adminToken = await loginUser(apiUrl, loginId, DEFAULT_E2E_PASSWORD);
  return { company, admin, adminToken, loginId, password: DEFAULT_E2E_PASSWORD, unique };
};

/**
 * Logs in a human account and returns its `access_token` cookie value.
 *
 * @param apiUrl - API origin.
 * @param loginId - Login identifier (unique per database).
 * @param password - Account password.
 * @returns The `access_token` cookie value.
 * @throws {Error} When login fails.
 *
 * @example
 * ```ts
 * const token = await loginUser(apiUrl, loginId, password);
 * ```
 */
export const loginUser = async (
  apiUrl: string,
  loginId: string,
  password: string,
): Promise<string> => loginForToken(apiUrl, loginId, password);

/**
 * Creates an additional user in a company via the `/system` bootstrap API.
 *
 * @param apiUrl - DTP API origin.
 * @param companyUid - Target company.
 * @param input - User payload.
 * @returns The created user.
 * @throws {Error} When creation fails.
 *
 * @example
 * ```ts
 * const editor = await createSystemUser(apiUrl, company.uid, { loginId, password, name, companyRole: "MEMBER" });
 * ```
 */
export const createSystemUser = async (
  apiUrl: string,
  companyUid: string,
  input: {
    loginId: string;
    password: string;
    name: string;
    companyRole: 'ADMIN' | 'OPERATOR' | 'MEMBER';
    email?: string;
    deptUid?: string;
  },
): Promise<UserDto> =>
  expectOk<UserDto>(
    await request(apiUrl, `/system/companies/${companyUid}/users`, {
      method: 'POST',
      body: input,
    }),
    'create system user',
  );

/**
 * Creates a department via the `/system` bootstrap API.
 *
 * @param apiUrl - DTP API origin.
 * @param companyUid - Target company.
 * @param input - Department payload.
 * @returns The created department.
 * @throws {Error} When creation fails.
 *
 * @example
 * ```ts
 * await createSystemDept(apiUrl, company.uid, { name: "Editorial", sort: 1 });
 * ```
 */
export const createSystemDept = async (
  apiUrl: string,
  companyUid: string,
  input: { name: string; sort?: number },
): Promise<DeptDto> =>
  expectOk<DeptDto>(
    await request(apiUrl, `/system/companies/${companyUid}/depts`, {
      method: 'POST',
      body: input,
    }),
    'create system dept',
  );

/**
 * Deletes a company (cascading its company-scoped rows) through `/system`.
 *
 * @param apiUrl - DTP API origin.
 * @param companyUid - Company to delete.
 * @returns Nothing.
 * @throws {Error} When deletion fails.
 *
 * @example
 * ```ts
 * await deleteSystemCompany(apiUrl, ctx.company.uid);
 * ```
 */
export const deleteSystemCompany = async (apiUrl: string, companyUid: string): Promise<void> => {
  const response = await request(apiUrl, `/system/companies/${companyUid}`, { method: 'DELETE' });
  expectNoContent(response, 'delete company');
};

// ── Titles / editions / documents ──────────────────────────────────────────

export const createTitle = async (
  token: string,
  apiUrl: string,
  input: { name: string; publicationType?: 'BOOK' | 'MAGAZINE'; subtitle?: string; imprint?: string },
): Promise<TitleDto> =>
  expectOk<TitleDto>(
    await request(apiUrl, '/titles', {
      method: 'POST',
      token,
      body: { publicationType: 'BOOK', ...input },
    }),
    'create title',
  );

export const getTitle = async (
  token: string,
  apiUrl: string,
  uid: string,
): Promise<TitleDto> =>
  expectOk<TitleDto>(await request(apiUrl, `/titles/${uid}`, { token }), 'get title');

export type CreateEditionInput = {
  titleUid: string;
  publicationType: 'BOOK' | 'MAGAZINE';
  name: string;
  printingNo?: number;
  issueNo?: number;
  editionNo?: number;
  volumeNo?: number;
  trimWidthMm?: number;
  trimHeightMm?: number;
  bindingType?: 'PERFECT' | 'SADDLE_STITCH' | 'HARDCOVER';
  paperThicknessMm?: number;
  boardThicknessMm?: number;
  printRun?: number;
};

export const createEdition = async (
  token: string,
  apiUrl: string,
  input: CreateEditionInput,
): Promise<EditionDto> =>
  expectOk<EditionDto>(
    await request(apiUrl, '/editions', { method: 'POST', token, body: input }),
    'create edition',
  );

export const getEdition = async (
  token: string,
  apiUrl: string,
  uid: string,
): Promise<EditionDto> =>
  expectOk<EditionDto>(await request(apiUrl, `/editions/${uid}`, { token }), 'get edition');

export const changeEditionStatus = async (
  token: string,
  apiUrl: string,
  uid: string,
  to: string,
): Promise<EditionDto> =>
  expectOk<EditionDto>(
    await request(apiUrl, `/editions/${uid}/status`, { method: 'PATCH', token, body: { to } }),
    `edition status -> ${to}`,
  );

export const forkEdition = async (
  token: string,
  apiUrl: string,
  uid: string,
  body: { forkReason: 'REPRINT' | 'REVISION'; name: string; printingNo?: number },
): Promise<EditionDto> =>
  expectOk<EditionDto>(
    await request(apiUrl, `/editions/${uid}/fork`, { method: 'POST', token, body }),
    'fork edition',
  );

export const createDocument = async (
  token: string,
  apiUrl: string,
  input: { editionUid: string; title: string },
): Promise<DocumentDto> =>
  expectOk<DocumentDto>(
    await request(apiUrl, '/documents', { method: 'POST', token, body: input }),
    'create document',
  );

export const getDocument = async (
  token: string,
  apiUrl: string,
  uid: string,
): Promise<DocumentDto> =>
  expectOk<DocumentDto>(await request(apiUrl, `/documents/${uid}`, { token }), 'get document');

export const listDocuments = async (
  token: string,
  apiUrl: string,
  editionUid: string,
): Promise<DocumentDto[]> => {
  const response = await request(
    apiUrl,
    `/documents?editionUid=${encodeURIComponent(editionUid)}&page=1&limit=100`,
    { token },
  );
  return expectOk<{ items: DocumentDto[]; total: number }>(response, 'list documents').items;
};

export const getDocumentContent = async (
  token: string,
  apiUrl: string,
  uid: string,
): Promise<DocumentContentDto> =>
  expectOk<DocumentContentDto>(
    await request(apiUrl, `/documents/${uid}/content`, { token }),
    'get document content',
  );

export const putDocumentContentRaw = (
  token: string,
  apiUrl: string,
  uid: string,
  data: Record<string, unknown>,
  baseVersion: number,
): Promise<ApiResponse> =>
  request(apiUrl, `/documents/${uid}/content`, {
    method: 'PUT',
    token,
    body: { data, baseVersion },
  });

export const putDocumentContent = async (
  token: string,
  apiUrl: string,
  uid: string,
  data: Record<string, unknown>,
  baseVersion: number,
): Promise<{ version: number }> =>
  expectOk<{ version: number }>(
    await putDocumentContentRaw(token, apiUrl, uid, data, baseVersion),
    'put document content',
  );

export const releaseDocumentLock = async (
  token: string,
  apiUrl: string,
  uid: string,
): Promise<void> => {
  const response = await request(
    apiUrl,
    `/documents/${uid}/lock?force=true&reason=e2e-cleanup`,
    { method: 'DELETE', token },
  );
  expectNoContent(response, 'release document lock');
};

export const exportDocumentPdf = async (
  token: string,
  apiUrl: string,
  uid: string,
  body: Record<string, unknown> = {},
): Promise<{ response: ApiResponse; elapsedMs: number }> => {
  const startedAt = performance.now();
  const response = await request(apiUrl, `/documents/${uid}/export-pdf`, {
    method: 'POST',
    token,
    body,
  });
  return { response, elapsedMs: performance.now() - startedAt };
};

// ── Books ──────────────────────────────────────────────────────────────────

export const createBook = async (
  token: string,
  apiUrl: string,
  input: { editionUid: string; name: string; description?: string },
): Promise<BookDto> =>
  expectOk<BookDto>(
    await request(apiUrl, '/books', { method: 'POST', token, body: input }),
    'create book',
  );

export const getBook = async (token: string, apiUrl: string, uid: string): Promise<BookDto> =>
  expectOk<BookDto>(await request(apiUrl, `/books/${uid}`, { token }), 'get book');

export const addBookDocument = async (
  token: string,
  apiUrl: string,
  bookUid: string,
  body: { documentUid?: string; title?: string; numberingOverride?: Record<string, unknown> },
): Promise<BookDocumentDto> =>
  expectOk<BookDocumentDto>(
    await request(apiUrl, `/books/${bookUid}/documents`, { method: 'POST', token, body }),
    'add book document',
  );

export const updateBook = async (
  token: string,
  apiUrl: string,
  bookUid: string,
  body: {
    version: number;
    name?: string;
    description?: string | null;
    styleSourceDocUid?: string | null;
    numberingOptions?: Record<string, unknown> | null;
  },
): Promise<BookDto> =>
  expectOk<BookDto>(
    await request(apiUrl, `/books/${bookUid}`, { method: 'PATCH', token, body }),
    'update book',
  );

export const updateBookDocument = async (
  token: string,
  apiUrl: string,
  bookUid: string,
  documentUid: string,
  body: { title?: string; numberingOverride?: Record<string, unknown> | null },
): Promise<BookDocumentDto> =>
  expectOk<BookDocumentDto>(
    await request(apiUrl, `/books/${bookUid}/documents/${documentUid}`, {
      method: 'PATCH',
      token,
      body,
    }),
    'update book document',
  );

export const exportBookPdfRaw = (
  token: string,
  apiUrl: string,
  bookUid: string,
  body: Record<string, unknown> = {},
): Promise<ApiResponse> =>
  request(apiUrl, `/books/${bookUid}/export-pdf`, { method: 'POST', token, body });

export const exportBookPdf = async (
  token: string,
  apiUrl: string,
  bookUid: string,
  body: Record<string, unknown> = {},
): Promise<{ response: ApiResponse; elapsedMs: number }> => {
  const startedAt = performance.now();
  const response = await exportBookPdfRaw(token, apiUrl, bookUid, body);
  return { response, elapsedMs: performance.now() - startedAt };
};

export const packageBook = async (
  token: string,
  apiUrl: string,
  bookUid: string,
  body: Record<string, unknown> = {},
): Promise<OutputJobCreatedDto> =>
  expectOk<OutputJobCreatedDto>(
    await request(apiUrl, `/books/${bookUid}/package`, { method: 'POST', token, body }),
    'package book',
  );

// ── Output jobs ────────────────────────────────────────────────────────────

export const getOutputJob = async (
  token: string,
  apiUrl: string,
  jobUid: string,
): Promise<OutputJobDto> =>
  expectOk<OutputJobDto>(await request(apiUrl, `/output-jobs/${jobUid}`, { token }), 'get output job');

export type JobPollSample = {
  elapsedMs: number;
  status: string;
  progress: number;
};

/**
 * Polls `GET /output-jobs/:uid` until the job reaches a terminal state.
 *
 * @param token - Session cookie value.
 * @param apiUrl - API origin.
 * @param jobUid - Output job UID.
 * @param options - Timeout, poll interval and per-sample callback.
 * @returns Terminal job plus the observed polling samples.
 * @throws {Error} When the job fails/cancels or the timeout elapses.
 *
 * @example
 * ```ts
 * const { job, samples } = await waitForOutputJob(token, apiUrl, jobUid);
 * ```
 */
export const waitForOutputJob = async (
  token: string,
  apiUrl: string,
  jobUid: string,
  options: {
    timeoutMs?: number;
    intervalMs?: number;
    onSample?: (job: OutputJobDto, sample: JobPollSample) => void;
  } = {},
): Promise<{ job: OutputJobDto; samples: JobPollSample[] }> => {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const intervalMs = options.intervalMs ?? 50;
  const startedAt = performance.now();
  const samples: JobPollSample[] = [];
  let lastJob: OutputJobDto | null = null;

  for (;;) {
    const job = await getOutputJob(token, apiUrl, jobUid);
    lastJob = job;
    const sample: JobPollSample = {
      elapsedMs: performance.now() - startedAt,
      status: job.status,
      progress: job.progress,
    };
    samples.push(sample);
    options.onSample?.(job, sample);
    if (job.status === 'COMPLETED') return { job, samples };
    if (job.status === 'FAILED') {
      throw new Error(`OutputJob ${jobUid} failed: ${job.errorCode ?? ''} ${job.errorMessage ?? ''}`);
    }
    if (job.status === 'CANCELLED') {
      throw new Error(`OutputJob ${jobUid} was cancelled`);
    }
    if (performance.now() - startedAt > timeoutMs) {
      throw new Error(
        `Timed out waiting for OutputJob ${jobUid} (last status ${lastJob?.status ?? 'unknown'}, progress ${String(lastJob?.progress ?? 0)})`,
      );
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, intervalMs);
    });
  }
};

export const downloadOutputJob = async (
  token: string,
  apiUrl: string,
  jobUid: string,
): Promise<{ buffer: Buffer; contentType: string; contentDisposition: string }> => {
  const response = await request(apiUrl, `/output-jobs/${jobUid}/download`, { token });
  if (response.status !== 200) {
    throw new Error(`download job ${jobUid} failed (${response.status}): ${response.text}`);
  }
  return {
    buffer: response.buffer,
    contentType: response.headers.get('content-type') ?? '',
    contentDisposition: response.headers.get('content-disposition') ?? '',
  };
};

// ── Resources (admin fonts/colors + title overrides) ───────────────────────

export const uploadFont = async (
  token: string,
  apiUrl: string,
  input: { name: string; fileBuffer: Buffer; fileName: string; titleUid?: string; sort?: number },
): Promise<FontDto> => {
  const form = new FormData();
  form.append('name', input.name);
  form.append('sort', String(input.sort ?? 0));
  form.append('isUse', 'true');
  if (input.titleUid !== undefined) form.append('titleUid', input.titleUid);
  form.append('file', new Blob([new Uint8Array(input.fileBuffer)]), input.fileName);
  return expectOk<FontDto>(
    await request(apiUrl, '/admin/fonts/upload', { method: 'POST', token, form }),
    'upload font',
  );
};

export const createColor = async (
  token: string,
  apiUrl: string,
  input: { name: string; c: number; m: number; y: number; k: number; sort?: number },
): Promise<ColorDto> =>
  expectOk<ColorDto>(
    await request(apiUrl, '/admin/colors', {
      method: 'POST',
      token,
      body: { sort: 0, isUse: true, ...input },
    }),
    'create color',
  );

export const setTitleFontPolicy = async (
  token: string,
  apiUrl: string,
  titleUid: string,
  body: { policyMode: 'INHERIT_ALL' | 'ALLOWLIST' | 'EXTEND'; items: Array<{ fontUid: string; sort: number }> },
): Promise<Record<string, unknown>> =>
  expectOk<Record<string, unknown>>(
    await request(apiUrl, `/titles/${titleUid}/font-policy`, {
      method: 'PUT',
      token,
      body,
    }),
    'set title font policy',
  );

export const setTitleColorOverride = async (
  token: string,
  apiUrl: string,
  titleUid: string,
  items: Array<{
    swatchKey: string;
    operation: 'OVERRIDE' | 'EXTEND' | 'HIDE';
    c?: number | null;
    m?: number | null;
    y?: number | null;
    k?: number | null;
    sort?: number;
  }>,
): Promise<Record<string, unknown>> =>
  expectOk<Record<string, unknown>>(
    await request(apiUrl, `/titles/${titleUid}/color-override`, {
      method: 'PUT',
      token,
      body: { items },
    }),
    'set title color override',
  );

export const getResources = async (
  token: string,
  apiUrl: string,
  titleUid?: string,
): Promise<ResourceBundleDto> =>
  expectOk<ResourceBundleDto>(
    await request(
      apiUrl,
      titleUid === undefined
        ? '/resources'
        : `/resources?titleUid=${encodeURIComponent(titleUid)}`,
      { token },
    ),
    'get resources',
  );

// ── Assets ─────────────────────────────────────────────────────────────────

export const uploadAsset = async (
  token: string,
  apiUrl: string,
  input: {
    name: string;
    fileBuffer: Buffer;
    fileName: string;
    mimeType?: string;
    titleUid?: string;
    tags?: string[];
  },
): Promise<AssetDto> => {
  const form = new FormData();
  form.append('name', input.name);
  form.append('tags', JSON.stringify(input.tags ?? []));
  if (input.titleUid !== undefined) form.append('titleUid', input.titleUid);
  form.append(
    'file',
    new Blob([new Uint8Array(input.fileBuffer)], { type: input.mimeType ?? 'image/png' }),
    input.fileName,
  );
  return expectOk<AssetDto>(
    await request(apiUrl, '/assets', { method: 'POST', token, form }),
    'upload asset',
  );
};

export const addAssetVersion = async (
  token: string,
  apiUrl: string,
  assetUid: string,
  input: { fileBuffer: Buffer; fileName: string; mimeType?: string },
): Promise<AssetVersionDto> => {
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(input.fileBuffer)], { type: input.mimeType ?? 'image/png' }),
    input.fileName,
  );
  return expectOk<AssetVersionDto>(
    await request(apiUrl, `/assets/${assetUid}/versions`, { method: 'POST', token, form }),
    'add asset version',
  );
};

export const getAssetOriginal = async (
  token: string,
  apiUrl: string,
  assetUid: string,
  versionNo: number,
): Promise<Buffer> => {
  const response = await request(apiUrl, `/assets/${assetUid}/versions/${versionNo}/original`, {
    token,
  });
  if (response.status !== 200) {
    throw new Error(`get asset original failed (${response.status}): ${response.text}`);
  }
  return response.buffer;
};

export const getAssetPlacements = async (
  token: string,
  apiUrl: string,
  assetUid: string,
): Promise<AssetPlacementDto[]> =>
  expectOk<{ items: AssetPlacementDto[]; total: number }>(
    await request(apiUrl, `/assets/${assetUid}/placements`, { token }),
    'get asset placements',
  ).items;

export const listAssetVersions = async (
  token: string,
  apiUrl: string,
  assetUid: string,
): Promise<AssetVersionDto[]> =>
  expectOk<{ items: AssetVersionDto[]; total: number }>(
    await request(apiUrl, `/assets/${assetUid}/versions`, { token }),
    'list asset versions',
  ).items;

// ── Role assignments ───────────────────────────────────────────────────────

export const assignTitleRole = async (
  token: string,
  apiUrl: string,
  input: { userUid: string; titleUid: string; role: string; effect?: 'ALLOW' | 'DENY' },
): Promise<RoleAssignmentDto> =>
  expectOk<RoleAssignmentDto>(
    await request(apiUrl, '/admin/role-assignments', {
      method: 'POST',
      token,
      body: { effect: 'ALLOW', ...input },
    }),
    'assign title role',
  );

export const colorsByName = (colors: readonly EffectiveColorDto[]): Map<string, EffectiveColorDto> =>
  new Map(colors.map((color) => [color.name, color]));

export type { DeptDto, FontDto };
