import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createAdapter: vi.fn((bookPath: string) => ({ kind: "adapter", bookPath })),
  generateBookPdf: vi.fn(),
  loadOutputIntent: vi.fn(),
  resolveIccDir: vi.fn(() => "/mock/icc"),
  disconnect: vi.fn(async () => undefined),
  loggerWarn: vi.fn(),
}));

vi.mock("@publix/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@publix/core")>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: mocks.loggerWarn,
      error: vi.fn(),
    }),
  };
});

vi.mock("@publix/pdf-renderer", () => ({
  createLocalFileBookDataSourceAdapter: mocks.createAdapter,
  generateBookPdf: mocks.generateBookPdf,
  loadPdfx4OutputIntent: mocks.loadOutputIntent,
  resolvePdfx4IccDir: mocks.resolveIccDir,
}));

vi.mock("../document-pdf/dtp-pdf-resource.provider.js", () => ({
  DtpPdfResourceProvider: class {
    constructor(
      public readonly companyUid: string,
      public readonly titleUid: string | null,
    ) {}
  },
}));

vi.mock("@publix/dtp-db", () => ({
  prisma: { $disconnect: mocks.disconnect },
}));

import { parseArgs, renderPubxbook } from "./render-pubxbook-cli.js";

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(() => {
  mocks.generateBookPdf.mockReset();
  mocks.loadOutputIntent.mockReset();
  mocks.resolveIccDir.mockClear();
});

describe("render-pubxbook-cli parseArgs", () => {
  it("parses required flags and optional --title", () => {
    const parsed = parseArgs([
      "--book",
      "tmp/book.pubxbook",
      "--out",
      "tmp/out.pdf",
      "--company",
      "comp-1",
      "--title",
      "title-1",
    ]);

    expect(parsed).toEqual({
      book: resolve("tmp/book.pubxbook"),
      out: resolve("tmp/out.pdf"),
      companyUid: "comp-1",
      titleUid: "title-1",
    });
  });

  it("defaults titleUid to null when --title is omitted", () => {
    const parsed = parseArgs([
      "--book",
      "tmp/book.pubxbook",
      "--out",
      "tmp/out.pdf",
      "--company",
      "comp-1",
    ]);

    expect(parsed.titleUid).toBeNull();
  });

  it("throws when a required flag is missing", () => {
    expect(() => parseArgs(["--book", "tmp/book.pubxbook", "--out", "tmp/out.pdf"])).toThrow(
      /Usage:/,
    );
  });

  it("throws when a flag has no following value", () => {
    expect(() => parseArgs(["--book"])).toThrow(/Missing value for --book/);
  });
});

describe("WP-17: render-pubxbook-cli PDF/X flags", () => {
  it("parses --pdfx4/--pdfx1a and --spot-color-policy, rejecting mutual exclusion and invalid policy", () => {
    const pdfx4 = parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--pdfx4", "fogra39",
      "--spot-color-policy", "preserve",
    ]);
    expect(pdfx4).toMatchObject({
      pdfx4: "fogra39",
      spotColorPolicy: "preserve",
    });
    expect(pdfx4).not.toHaveProperty("pdfx1a");

    const pdfx1a = parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--pdfx1a", "japan-color-2001-coated",
      "--spot-color-policy", "convert-to-process",
    ]);
    expect(pdfx1a).toMatchObject({
      pdfx1a: "japan-color-2001-coated",
      spotColorPolicy: "convert-to-process",
    });
    expect(pdfx1a).not.toHaveProperty("pdfx4");

    expect(() => parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--pdfx4", "fogra39",
      "--pdfx1a", "fogra39",
    ])).toThrow(/mutually exclusive/);
    expect(() => parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--spot-color-policy", "invalid",
    ])).toThrow(/spot-color-policy/);

    const jpx = parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--pdfx4", "fogra39",
      "--jpx-policy", "preserve",
    ]);
    expect(jpx).toMatchObject({ pdfx4: "fogra39", jpxPolicy: "preserve" });
    expect(() => parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--pdfx4", "fogra39",
      "--jpx-policy", "invalid",
    ])).toThrow(/jpx-policy/);
  });

  it("FC-15: warns when --spot-color-policy is passed without --pdfx4/--pdfx1a", () => {
    mocks.loggerWarn.mockClear();
    const parsed = parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--spot-color-policy", "preserve",
    ]);
    expect(parsed.spotColorPolicy).toBe("preserve");
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      "--spot-color-policy has no effect without --pdfx4 or --pdfx1a",
    );
  });

  it("loads the output intent and forwards pdfx/pdfx1a options to generateBookPdf", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pubxbook-cli-"));
    tempDirs.push(dir);
    const sourcePdf = join(dir, "result.pdf");
    await writeFile(sourcePdf, "%PDF-1.6\n");
    const outputIntent = { outputConditionIdentifier: "FOGRA39", iccProfile: new Uint8Array([1]) };
    mocks.loadOutputIntent.mockResolvedValue(outputIntent);
    mocks.generateBookPdf.mockResolvedValue({ pdfPath: sourcePdf, totalPdfPages: 1, bytes: 9 });

    const pdfx4Out = join(dir, "x4.pdf");
    await renderPubxbook({
      book: resolve("tmp/book.pubxbook"),
      out: join(dir, "x4.pdf"),
      companyUid: "comp-1",
      titleUid: "title-1",
      pdfx4: "fogra39",
      spotColorPolicy: "preserve",
      jpxPolicy: "preserve",
    });
    expect(mocks.resolveIccDir).toHaveBeenCalledWith(expect.objectContaining({
      packageName: "@publix/dtp-pdf-gen",
    }));
    expect(mocks.loadOutputIntent).toHaveBeenCalledWith({
      presetId: "fogra39",
      iccDir: "/mock/icc",
    });
    expect(mocks.generateBookPdf).toHaveBeenCalledWith(expect.objectContaining({
      pdfx: expect.objectContaining({
        outputIntent,
        documentTitle: "title-1",
        documentKey: resolve("tmp/book.pubxbook"),
        spotColorPolicy: "preserve",
        jpxPolicy: "preserve",
      }),
    }));
    expect(mocks.generateBookPdf.mock.calls[0]?.[0]).not.toHaveProperty("pdfx1a");

    mocks.generateBookPdf.mockReset();
    await writeFile(sourcePdf, "%PDF-1.6\n");
    mocks.generateBookPdf.mockResolvedValue({ pdfPath: sourcePdf, totalPdfPages: 1, bytes: 9 });
    await renderPubxbook({
      book: resolve("tmp/book.pubxbook"),
      out: join(dir, "x1a.pdf"),
      companyUid: "comp-1",
      titleUid: null,
      pdfx1a: "fogra39",
      spotColorPolicy: "convert-to-process",
    });
    expect(mocks.generateBookPdf).toHaveBeenCalledWith(expect.objectContaining({
      pdfx1a: expect.objectContaining({
        outputIntent,
        documentTitle: "comp-1",
        documentKey: resolve("tmp/book.pubxbook"),
        spotColorPolicy: "convert-to-process",
        flatten: expect.objectContaining({ dpi: expect.any(Number), quality: expect.any(Number) }),
      }),
    }));
  });
});
