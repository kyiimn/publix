import { copyFile, mkdir, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createLogger } from "@publix/core";
import { createLocalFileBookDataSourceAdapter, generateBookPdf } from "@publix/pdf-renderer";
import { DtpPdfResourceProvider } from "../document-pdf/dtp-pdf-resource.provider.js";
import { prisma } from "@publix/dtp-db";

const logger = createLogger("render-pubxbook-cli");

type CliArgs = {
  book: string;
  out: string;
  companyUid: string;
  titleUid: string | null;
};

/**
 * Parses `--book`, `--out`, `--company` and optional `--title` CLI arguments.
 *
 * @param argv - Argument vector (`process.argv.slice(2)`).
 * @returns Parsed required paths and company/title identifiers.
 * @throws {Error} When a required argument is missing or malformed.
 *
 * @example
 * ```ts
 * parseArgs(["--book", "my-book.pubxbook", "--out", "out.pdf", "--company", "c1"]);
 * ```
 */
const parseArgs = (argv: readonly string[]): CliArgs => {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === undefined || !key.startsWith("--")) continue;
    const value = argv[i + 1];
    if (value === undefined) {
      throw new Error(`Missing value for ${key}`);
    }
    values.set(key.slice(2), value);
    i += 1;
  }
  const book = values.get("book");
  const out = values.get("out");
  const companyUid = values.get("company");
  if (book === undefined || out === undefined || companyUid === undefined) {
    throw new Error(
      "Usage: render-pubxbook-cli --book <path.pubxbook> --out <out.pdf> --company <companyUid> [--title <titleUid>]",
    );
  }
  return {
    book: resolve(book),
    out: resolve(out),
    companyUid,
    titleUid: values.get("title") ?? null,
  };
};

/**
 * Renders a storage-neutral `.pubxbook` file to a single PDF using the same
 * `generateBookPdf` pipeline and DTP effective resources as the DB daemon.
 *
 * @param args - Parsed CLI arguments.
 * @returns The output PDF path, physical page count, and byte size.
 * @throws {Error} When the manifest is invalid or rendering fails.
 *
 * @example
 * ```ts
 * const result = await renderPubxbook({ book: "/tmp/a.pubxbook", out: "/tmp/a.pdf", companyUid: "c1", titleUid: null });
 * ```
 */
const renderPubxbook = async (
  args: CliArgs,
): Promise<{ pdfPath: string; totalPdfPages: number; bytes: number }> => {
  const dataSource = createLocalFileBookDataSourceAdapter(args.book);
  const resourceProvider = new DtpPdfResourceProvider(args.companyUid, args.titleUid);
  const result = await generateBookPdf({ dataSource, resourceProvider });
  try {
    await mkdir(dirname(args.out), { recursive: true });
    await copyFile(result.pdfPath, args.out);
    return { pdfPath: args.out, totalPdfPages: result.totalPdfPages, bytes: result.bytes };
  } finally {
    await unlink(result.pdfPath).catch(() => undefined);
  }
};

const main = async (): Promise<void> => {
  let bookArg = "";
  try {
    const args = parseArgs(process.argv.slice(2));
    bookArg = args.book;
    const result = await renderPubxbook(args);
    process.stdout.write(`${JSON.stringify({ ok: true, data: result })}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error("Failed to render .pubxbook", { book: bookArg, error: message });
    process.stderr.write(`${JSON.stringify({ ok: false, message })}\n`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
};

if (process.env.VITEST === undefined) {
  void main();
}

export { parseArgs, renderPubxbook };
