import { copyFile, mkdir, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createLogger } from "@publix/core";
import { resolvePdfx1aFlattenSettings } from "@publix/dto";
import {
  createLocalFileBookDataSourceAdapter,
  generateBookPdf,
  loadPdfx4OutputIntent,
  resolvePdfx4IccDir,
  type Pdfx1aOptions,
  type Pdfx4Options,
} from "@publix/pdf-renderer";
import { DtpPdfResourceProvider } from "../document-pdf/dtp-pdf-resource.provider.js";
import { prisma } from "@publix/dtp-db";

const logger = createLogger("render-pubxbook-cli");

type CliArgs = {
  book: string;
  out: string;
  companyUid: string;
  titleUid: string | null;
  pdfx4?: string;
  pdfx1a?: string;
  spotColorPolicy?: "convert-to-process" | "preserve";
  jpxPolicy?: "reencode" | "preserve";
};

/**
 * Parses `--book`, `--out`, `--company`, optional `--title`, PDF/X profile
 * preset flags (`--pdfx4` / `--pdfx1a`), and `--spot-color-policy` arguments.
 *
 * @param argv - Argument vector (`process.argv.slice(2)`).
 * @returns Parsed required paths, company/title identifiers, and optional PDF/X settings.
 * @throws {Error} When a required argument is missing or malformed, `--pdfx4` and
 *   `--pdfx1a` are combined, or `--spot-color-policy` is invalid.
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
      "Usage: render-pubxbook-cli --book <path.pubxbook> --out <out.pdf> --company <companyUid> [--title <titleUid>] [--pdfx4 <presetId> | --pdfx1a <presetId>] [--spot-color-policy <convert-to-process|preserve>] [--jpx-policy <reencode|preserve>]",
    );
  }
  const pdfx4 = values.get("pdfx4");
  const pdfx1a = values.get("pdfx1a");
  if (pdfx4 !== undefined && pdfx1a !== undefined) {
    throw new Error("--pdfx4 and --pdfx1a are mutually exclusive");
  }
  const spotColorPolicyRaw = values.get("spot-color-policy");
  let spotColorPolicy: "convert-to-process" | "preserve" | undefined;
  if (spotColorPolicyRaw !== undefined) {
    if (spotColorPolicyRaw !== "convert-to-process" && spotColorPolicyRaw !== "preserve") {
      throw new Error("--spot-color-policy must be convert-to-process or preserve");
    }
    spotColorPolicy = spotColorPolicyRaw;
  }
  const jpxPolicyRaw = values.get("jpx-policy");
  let jpxPolicy: "reencode" | "preserve" | undefined;
  if (jpxPolicyRaw !== undefined) {
    if (jpxPolicyRaw !== "reencode" && jpxPolicyRaw !== "preserve") {
      throw new Error("--jpx-policy must be reencode or preserve");
    }
    jpxPolicy = jpxPolicyRaw;
  }
  if (spotColorPolicy !== undefined && pdfx4 === undefined && pdfx1a === undefined) {
    logger.warn("--spot-color-policy has no effect without --pdfx4 or --pdfx1a");
  }
  if (jpxPolicy !== undefined && pdfx4 === undefined) {
    logger.warn("--jpx-policy has no effect without --pdfx4");
  }
  return {
    book: resolve(book),
    out: resolve(out),
    companyUid,
    titleUid: values.get("title") ?? null,
    ...(pdfx4 !== undefined && { pdfx4 }),
    ...(pdfx1a !== undefined && { pdfx1a }),
    ...(spotColorPolicy !== undefined && { spotColorPolicy }),
    ...(jpxPolicy !== undefined && { jpxPolicy }),
  };
};

/**
 * Builds renderer PDF/X-4 or PDF/X-1a options from CLI arguments.
 *
 * @param args - Parsed CLI arguments.
 * @returns `{ pdfx }`, `{ pdfx1a }`, or `{}` when no PDF/X profile was requested.
 * @throws {Error} When the ICC directory cannot be resolved or the preset cannot be loaded.
 */
const buildCliPdfxOptions = async (
  args: CliArgs,
): Promise<{ pdfx?: Pdfx4Options; pdfx1a?: Pdfx1aOptions }> => {
  const presetId = args.pdfx4 ?? args.pdfx1a;
  if (presetId === undefined) return {};
  const iccDir = process.env.PDFX4_ICC_DIR?.trim()
    || resolvePdfx4IccDir({ packageName: "@publix/dtp-pdf-gen", fromUrl: import.meta.url });
  const outputIntent = await loadPdfx4OutputIntent({ presetId, iccDir });
  const shared = {
    outputIntent,
    documentTitle: args.titleUid ?? args.companyUid,
    documentKey: args.book,
    ...(args.spotColorPolicy !== undefined && { spotColorPolicy: args.spotColorPolicy }),
  };
  if (args.pdfx4 !== undefined) {
    return {
      pdfx: {
        ...shared,
        ...(args.jpxPolicy !== undefined && { jpxPolicy: args.jpxPolicy }),
      },
    };
  }
  return {
    pdfx1a: {
      ...shared,
      flatten: resolvePdfx1aFlattenSettings({ env: process.env }),
    },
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
  const pdfxOptions = await buildCliPdfxOptions(args);
  const result = await generateBookPdf({
    dataSource,
    resourceProvider,
    ...pdfxOptions,
  });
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
