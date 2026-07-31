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
  validateExtension(fileType: string, extension: string): void;
}