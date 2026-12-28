import { copyFile, mkdir, readFile, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createLogger } from "@publix/core";
import {
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
  isPdfx1aOutputIntentPresetId,
  resolvePdfx1aFlattenSettings,
} from "@publix/dto";
import { inkManagerConfigSchema } from "@publix/dtp-dto";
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

const USAGE =
  "Usage: render-pubxbook-cli --book <path.pubxbook> --out <out.pdf> --company <companyUid> [--title <titleUid>] [--pdfx4 <presetId> | --pdfx1a <presetId>] [--pdfx1a-version <2001|2003>] [--spot-color-policy <convert-to-process|preserve>] [--jpx-policy <reencode|preserve>] [--flatten-dpi <72..2400>] [--flatten-quality <0..100>] [--assume-srgb-for-untagged-rgb <true|false>] [--reject-legacy-ai <true|false>] [--crop-marks <true|false>] [--bleed-marks <true|false>] [--registration-marks <true|false>] [--ink-manager-json <path>]";

type CliArgs = {
  book: string;
  out: string;
  companyUid: string;
  titleUid: string | null;
  pdfx4?: string;
  pdfx1a?: string;
  pdfx1aVersion?: "2001" | "2003";
  spotColorPolicy?: "convert-to-process" | "preserve";
  jpxPolicy?: "reencode" | "preserve";
  flattenDpi?: number;
  flattenQuality?: number;
  assumeSrgbForUntaggedRgb?: boolean;
  rejectLegacyAi?: boolean;
  cropMarks?: boolean;
  bleedMarks?: boolean;
  useRegistrationMarks?: boolean;
  inkManagerJson?: string;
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
  if (argv.includes("--help") || argv.includes("-h")) {
    throw new Error(USAGE);
  }
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const rawKey = argv[i];
    if (rawKey === "--") {
      throw new Error("Invalid flag --");
    }
    if (rawKey === undefined || !rawKey.startsWith("--")) continue;
    const equalsIndex = rawKey.indexOf("=");
    if (equalsIndex >= 0) {
      const name = rawKey.slice(2, equalsIndex);
      const value = rawKey.slice(equalsIndex + 1);
      if (name.length === 0) {
        throw new Error(`Invalid flag ${rawKey}`);
      }
      if (value.length === 0) {
        throw new Error(`Missing value for --${name}`);
      }
      values.set(name, value);
      continue;
    }
    const key = rawKey;
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${key}`);
    }
    values.set(key.slice(2), value);
    i += 1;
  }
  const book = values.get("book");
  const out = values.get("out");
  const companyUid = values.get("company");
  if (book === undefined || out === undefined || companyUid === undefined) {
    throw new Error(USAGE);
  }
  const pdfx4 = values.get("pdfx4");
  const pdfx1a = values.get("pdfx1a");
  if (pdfx4 !== undefined && pdfx1a !== undefined) {
    throw new Error("--pdfx4 and --pdfx1a are mutually exclusive");
  }
  if (pdfx1a !== undefined && !isPdfx1aOutputIntentPresetId(pdfx1a)) {
    throw new Error(
      `--pdfx1a must be a CMYK OutputIntent preset (got ${pdfx1a})`,
    );
  }
  const pdfx1aVersionRaw = values.get("pdfx1a-version");
  let pdfx1aVersion: "2001" | "2003" | undefined;
  if (pdfx1aVersionRaw !== undefined) {
    if (pdfx1aVersionRaw !== "2001" && pdfx1aVersionRaw !== "2003") {
      throw new Error(`--pdfx1a-version must be 2001 or 2003 (got ${pdfx1aVersionRaw})`);
    }
    pdfx1aVersion = pdfx1aVersionRaw;
  }
  const parseBooleanFlag = (raw: string, flag: string): boolean => {
    if (raw === "true") return true;
    if (raw === "false") return false;
    throw new Error(`${flag} must be true or false`);
  };
  const parseIntegerFlag = (
    raw: string,
    flag: string,
    min: number,
    max: number,
  ): number => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw new Error(`${flag} must be an integer in ${min}..${max} (got ${raw})`);
    }
    return parsed;
  };
  const flattenDpiRaw = values.get("flatten-dpi");
  const flattenDpi = flattenDpiRaw === undefined
    ? undefined
    : parseIntegerFlag(
        flattenDpiRaw,
        "--flatten-dpi",
        PDFX1A_MIN_FLATTEN_DPI,
        PDFX1A_MAX_FLATTEN_DPI,
      );
  const flattenQualityRaw = values.get("flatten-quality");
  const flattenQuality = flattenQualityRaw === undefined
    ? undefined
    : parseIntegerFlag(
        flattenQualityRaw,
        "--flatten-quality",
        PDFX1A_MIN_FLATTEN_QUALITY,
        PDFX1A_MAX_FLATTEN_QUALITY,
      );
  const assumeSrgbRaw = values.get("assume-srgb-for-untagged-rgb");
  const assumeSrgbForUntaggedRgb = assumeSrgbRaw === undefined
    ? undefined
    : parseBooleanFlag(assumeSrgbRaw, "--assume-srgb-for-untagged-rgb");
  const rejectLegacyAiRaw = values.get("reject-legacy-ai");
  const rejectLegacyAi = rejectLegacyAiRaw === undefined
    ? undefined
    : parseBooleanFlag(rejectLegacyAiRaw, "--reject-legacy-ai");
  const cropMarksRaw = values.get("crop-marks");
  const cropMarks = cropMarksRaw === undefined
    ? undefined
    : parseBooleanFlag(cropMarksRaw, "--crop-marks");
  const bleedMarksRaw = values.get("bleed-marks");
  const bleedMarks = bleedMarksRaw === undefined
    ? undefined
    : parseBooleanFlag(bleedMarksRaw, "--bleed-marks");
  const registrationMarksRaw = values.get("registration-marks");
  const useRegistrationMarks = registrationMarksRaw === undefined
    ? undefined
    : parseBooleanFlag(registrationMarksRaw, "--registration-marks");
  const inkManagerJsonRaw = values.get("ink-manager-json");
  const inkManagerJson = inkManagerJsonRaw === undefined ? undefined : resolve(inkManagerJsonRaw);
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
  if (pdfx1aVersion !== undefined && pdfx1a === undefined) {
    logger.warn("--pdfx1a-version has no effect without --pdfx1a");
  }
  return {
    book: resolve(book),
    out: resolve(out),
    companyUid,
    titleUid: values.get("title") ?? null,
    ...(pdfx4 !== undefined && { pdfx4 }),
    ...(pdfx1a !== undefined && { pdfx1a }),
    ...(pdfx1aVersion !== undefined && { pdfx1aVersion }),
    ...(spotColorPolicy !== undefined && { spotColorPolicy }),
    ...(jpxPolicy !== undefined && { jpxPolicy }),
    ...(flattenDpi !== undefined && { flattenDpi }),
    ...(flattenQuality !== undefined && { flattenQuality }),
    ...(assumeSrgbForUntaggedRgb !== undefined && { assumeSrgbForUntaggedRgb }),
    ...(rejectLegacyAi !== undefined && { rejectLegacyAi }),
    ...(cropMarks !== undefined && { cropMarks }),
    ...(bleedMarks !== undefined && { bleedMarks }),
    ...(useRegistrationMarks !== undefined && { useRegistrationMarks }),
    ...(inkManagerJson !== undefined && { inkManagerJson }),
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
    ...(args.assumeSrgbForUntaggedRgb !== undefined && {
      assumeSrgbForUntaggedRgb: args.assumeSrgbForUntaggedRgb,
    }),
    ...(args.rejectLegacyAi !== undefined && { rejectLegacyAi: args.rejectLegacyAi }),
  };
  if (args.pdfx4 !== undefined) {
    return {
      pdfx: {
        ...shared,
        ...(args.jpxPolicy !== undefined && { jpxPolicy: args.jpxPolicy }),
        ...(process.env.PDFX4_QPDF_CHECK === "true" && { qpdfCheck: true }),
      },
    };
  }
  return {
    pdfx1a: {
      ...shared,
      ...(args.pdfx1aVersion !== undefined && { version: args.pdfx1aVersion }),
      flatten: resolvePdfx1aFlattenSettings({
        override: {
          ...(args.flattenDpi !== undefined && { flattenDpi: args.flattenDpi }),
          ...(args.flattenQuality !== undefined && { flattenQuality: args.flattenQuality }),
        },
        env: process.env,
      }),
      ...(process.env.PDFX1A_QPDF_CHECK === "true" && { qpdfCheck: true }),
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
  const printMarks =
    args.cropMarks !== undefined ||
    args.bleedMarks !== undefined ||
    args.useRegistrationMarks !== undefined
      ? {
          ...(args.cropMarks !== undefined && { cropMarks: args.cropMarks }),
          ...(args.bleedMarks !== undefined && { bleedMarks: args.bleedMarks }),
          ...(args.useRegistrationMarks !== undefined && {
            useRegistrationColorSpace: args.useRegistrationMarks,
          }),
        }
      : undefined;
  let inkManager: ReturnType<typeof inkManagerConfigSchema.parse> | undefined;
  if (args.inkManagerJson !== undefined) {
    const raw = await readFile(args.inkManagerJson, "utf8");
    inkManager = inkManagerConfigSchema.parse(JSON.parse(raw));
  }
  const result = await generateBookPdf({
    dataSource,
    resourceProvider,
    enableExternalArtworkSpots: true,
    ...pdfxOptions,
    ...(printMarks !== undefined && { printMarks }),
    ...(inkManager !== undefined && { inkManager }),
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
