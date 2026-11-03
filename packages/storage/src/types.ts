/**
 * Which date source a storage type uses for date-partitioned paths.
 *
 * - `'pubDate'`    — 게재일 (Publish.pubDate, YYYYMMDD → Date via parsePubDateToDate)
 * - `'createdAt'` — 생성일 (entity.createdAt, Date object)
 * - `null`         — date partitioning not used
 */
export type DateSource = 'pubDate' | 'createdAt' | null;

/**
 * Definition of a storage file type.
 *
 * @property extensions      - Allowed file extensions with leading dot, lowercase.
 * @property partitionByDate - Whether the path includes `yyyy/MM/dd` segments.
 * @property pathPrefix      - Top-level directory segment.
 * @property dateSource      - Which date to use for partitioning (see {@link DateSource}).
 */
export type FileTypeDef = {
  readonly extensions: readonly string[];
  readonly partitionByDate: boolean;
  readonly pathPrefix: string;
  readonly dateSource: DateSource;
};

/**
 * Storage provider interface — abstracts file persistence behind a provider.
 */
export interface IStorageProvider {
  save(
    fileType: string,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,
    dates?: { pubDate?: string; createdAt?: Date },
  ): Promise<string>;
  getPath(relativePath: string): string;
  read(relativePath: string): Promise<Buffer>;
  delete(relativePath: string): Promise<void>;
  writeRaw(relativePath: string, data: Buffer): Promise<void>;
  /**
   * Copies a local file into storage without loading the whole payload into memory.
   *
   * 대용량 산출물(예: 수백 면짜리 press PDF) 저장 경로용 — `writeRaw`(Buffer)와 달리
   * 전체 바이트를 힙에 올리지 않고 스트리밍 복사한다.
   *
   * @param relativePath - Storage-relative destination path
   * @param sourcePath - Absolute local source file path
   * @returns Resolved when the copy completes
   * @throws The underlying fs error is propagated when the source file is missing
   */
  copyRaw(relativePath: string, sourcePath: string): Promise<void>;
  validateExtension(fileType: string, extension: string): void;
}