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

  it("X1A-F07: parses flatten/artwork override flags and rejects invalid values and non-CMYK --pdfx1a presets", () => {
    const parsed = parseArgs([
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
      "--pdfx1a", "fogra39",
      "--flatten-dpi", "600",
      "--flatten-quality", "90",
      "--assume-srgb-for-untagged-rgb", "false",
      "--reject-legacy-ai", "true",
    ]);
    expect(parsed).toMatchObject({
      pdfx1a: "fogra39",
      flattenDpi: 600,
      flattenQuality: 90,
      assumeSrgbForUntaggedRgb: false,
      rejectLegacyAi: true,
    });

    const required = [
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
    ];
    expect(() => parseArgs([...required, "--pdfx1a", "srgb-iec61966-2-1"])).toThrow(/--pdfx1a/);
    expect(() => parseArgs([...required, "--pdfx1a", "wan-ifra-newspaper26v5-gray"])).toThrow(/--pdfx1a/);
    for (const invalid of ["71", "2401", "300.5", "abc", ""]) {
      expect(() => parseArgs([...required, "--flatten-dpi", invalid])).toThrow(/--flatten-dpi/);
    }
    for (const invalid of ["-1", "101", "50.5", "abc", " "]) {
      expect(() => parseArgs([...required, "--flatten-quality", invalid])).toThrow(/--flatten-quality/);
    }
    expect(() => parseArgs([...required, "--assume-srgb-for-untagged-rgb", "yes"])).toThrow(
      /--assume-srgb-for-untagged-rgb/,
    );
    expect(() => parseArgs([...required, "--reject-legacy-ai", "1"])).toThrow(/--reject-legacy-ai/);
    expect(parseArgs([...required, "--pdfx1a", "fogra39", "--pdfx1a-version", "2003"]))
      .toMatchObject({ pdfx1a: "fogra39", pdfx1aVersion: "2003" });
    expect(() => parseArgs([...required, "--pdfx1a-version", "2005"])).toThrow(/--pdfx1a-version/);
  });

  it("X1A-F07: forwards PDFX1A_QPDF_CHECK and flatten/artwork overrides to generateBookPdf", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pubxbook-cli-"));
    tempDirs.push(dir);
    const sourcePdf = join(dir, "result.pdf");
    await writeFile(sourcePdf, "%PDF-1.6\n");
    const outputIntent = { outputConditionIdentifier: "FOGRA39", iccProfile: new Uint8Array([1]) };
    mocks.loadOutputIntent.mockResolvedValue(outputIntent);
    mocks.generateBookPdf.mockResolvedValue({ pdfPath: sourcePdf, totalPdfPages: 1, bytes: 9 });

    const previousQpdf = process.env.PDFX1A_QPDF_CHECK;
    process.env.PDFX1A_QPDF_CHECK = "true";
    try {
      await renderPubxbook({
        book: resolve("tmp/book.pubxbook"),
        out: join(dir, "x1a.pdf"),
        companyUid: "comp-1",
        titleUid: "title-1",
        pdfx1a: "fogra39",
        flattenDpi: 150,
        flattenQuality: 80,
        assumeSrgbForUntaggedRgb: false,
        rejectLegacyAi: true,
      });
    } finally {
      if (previousQpdf === undefined) delete process.env.PDFX1A_QPDF_CHECK;
      else process.env.PDFX1A_QPDF_CHECK = previousQpdf;
    }

    expect(mocks.generateBookPdf).toHaveBeenCalledWith(expect.objectContaining({
      pdfx1a: expect.objectContaining({
        outputIntent,
        flatten: { dpi: 150, quality: 80 },
        qpdfCheck: true,
        assumeSrgbForUntaggedRgb: false,
        rejectLegacyAi: true,
      }),
    }));

    mocks.generateBookPdf.mockReset();
    await writeFile(sourcePdf, "%PDF-1.6\n");
    mocks.generateBookPdf.mockResolvedValue({ pdfPath: sourcePdf, totalPdfPages: 1, bytes: 9 });
    const previousQpdf4 = process.env.PDFX4_QPDF_CHECK;
    process.env.PDFX4_QPDF_CHECK = "true";
    try {
      await renderPubxbook({
        book: resolve("tmp/book.pubxbook"),
        out: join(dir, "x4.pdf"),
        companyUid: "comp-1",
        titleUid: null,
        pdfx4: "fogra39",
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: false,
      });
    } finally {
      if (previousQpdf4 === undefined) delete process.env.PDFX4_QPDF_CHECK;
      else process.env.PDFX4_QPDF_CHECK = previousQpdf4;
    }
    expect(mocks.generateBookPdf).toHaveBeenCalledWith(expect.objectContaining({
      pdfx: expect.objectContaining({
        qpdfCheck: true,
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: false,
      }),
    }));
  });

  it("X1A-H04: forwards --pdfx1a-version 2003 to generateBookPdf", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pubxbook-cli-"));
    tempDirs.push(dir);
    const sourcePdf = join(dir, "result.pdf");
    await writeFile(sourcePdf, "%PDF-1.6\n");
    const outputIntent = { outputConditionIdentifier: "FOGRA39", iccProfile: new Uint8Array([1]) };
    mocks.loadOutputIntent.mockResolvedValue(outputIntent);
    mocks.generateBookPdf.mockResolvedValue({ pdfPath: sourcePdf, totalPdfPages: 1, bytes: 9 });
    await renderPubxbook({
      book: resolve("tmp/book.pubxbook"),
      out: join(dir, "x1a-2003.pdf"),
      companyUid: "comp-1",
      titleUid: null,
      pdfx1a: "fogra39",
      pdfx1aVersion: "2003",
    });
    expect(mocks.generateBookPdf).toHaveBeenCalledWith(expect.objectContaining({
      pdfx1a: expect.objectContaining({
        outputIntent,
        version: "2003",
      }),
    }));
  });

  it("DTP-X1A-05: warns when --pdfx1a-version has no effect without --pdfx1a", () => {
    const required = [
      "--book", "tmp/book.pubxbook",
      "--out", "tmp/out.pdf",
      "--company", "comp-1",
    ];

    mocks.loggerWarn.mockClear();
    const standalone = parseArgs([...required, "--pdfx1a-version", "2003"]);
    expect(standalone.pdfx1aVersion).toBe("2003");
    expect(mocks.loggerWarn).toHaveBeenCalledTimes(1);
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      "--pdfx1a-version has no effect without --pdfx1a",
    );

    mocks.loggerWarn.mockClear();
    parseArgs([...required, "--pdfx4", "fogra39", "--pdfx1a-version", "2003"]);
    expect(mocks.loggerWarn).toHaveBeenCalledTimes(1);
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      "--pdfx1a-version has no effect without --pdfx1a",
    );

    mocks.loggerWarn.mockClear();
    parseArgs([...required, "--pdfx1a", "fogra39", "--pdfx1a-version", "2003"]);
    expect(mocks.loggerWarn).not.toHaveBeenCalled();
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

describe("WU-XP-19: render-pubxbook-cli printMarks and ink manager flags", () => {
  const required = [
    "--book", "tmp/book.pubxbook",
    "--out", "tmp/out.pdf",
    "--company", "comp-1",
  ];

  it("parses mark flags, registration marks, and ink-manager-json path; documents them in help", () => {
    const parsed = parseArgs([
      ...required,
      "--crop-marks", "true",
      "--bleed-marks", "false",
      "--registration-marks", "true",
      "--ink-manager-json", "tmp/ink-manager.json",
    ]);
    expect(parsed).toMatchObject({
      cropMarks: true,
      bleedMarks: false,
      useRegistrationMarks: true,
      inkManagerJson: resolve("tmp/ink-manager.json"),
    });
    expect(() => parseArgs([...required, "--crop-marks", "yes"])).toThrow(/--crop-marks/);
    expect(() => parseArgs([...required, "--bleed-marks", "1"])).toThrow(/--bleed-marks/);
    expect(() => parseArgs([...required, "--registration-marks", "on"])).toThrow(
      /--registration-marks/,
    );
    expect(() => parseArgs(["--help"])).toThrow(/--registration-marks/);
    expect(() => parseArgs(["--help"])).toThrow(/--ink-manager-json/);
  });

  it("parses --flag=value forms and rejects empty names or values", () => {
    const parsed = parseArgs([
      "--book=tmp/book.pubxbook",
      "--out=tmp/out.pdf",
      "--company=comp-1",
      "--pdfx4=fogra39",
      "--crop-marks=false",
      "--registration-marks=true",
      "--flatten-dpi=600",
      "--flatten-quality=90",
      "--reject-legacy-ai=true",
    ]);
    expect(parsed).toMatchObject({
      book: resolve("tmp/book.pubxbook"),
      out: resolve("tmp/out.pdf"),
      companyUid: "comp-1",
      pdfx4: "fogra39",
      cropMarks: false,
      useRegistrationMarks: true,
      flattenDpi: 600,
      flattenQuality: 90,
      rejectLegacyAi: true,
    });
    expect(() => parseArgs(["--=true"])).toThrow(/Invalid flag/);
    expect(() => parseArgs(["--book="])).toThrow(/Missing value for --book/);
    expect(() =>
      parseArgs(["--book=tmp/book.pubxbook", "--company="]),
    ).toThrow(/Missing value for --company/);
  });

  it("rejects standalone -- and avoids consuming a following --flag as a value", () => {
    expect(() =>
      parseArgs(["--", "--book", "a.pubxbook", "--out", "o.pdf", "--company", "c1"]),
    ).toThrow("Invalid flag --");
    expect(() =>
      parseArgs(["--book", "--out", "o.pdf", "--company", "c1"]),
    ).toThrow("Missing value for --book");
    expect(
      parseArgs(["--book=a=b.pubxbook", "--out", "o.pdf", "--company", "c1"]).book,
    ).toBe(resolve("a=b.pubxbook"));
  });

  it("reads and validates ink manager JSON and forwards printMarks/inkManager to generateBookPdf", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pubxbook-cli-ink-"));
    tempDirs.push(dir);
    const sourcePdf = join(dir, "result.pdf");
    const inkManagerPath = join(dir, "ink-manager.json");
    await writeFile(sourcePdf, "%PDF-1.6\n");
    const inkManager = {
      allSpotsToProcess: true,
      inks: { SpotA: { aliasTo: "SpotB", solidity: 0.8 } },
    };
    await writeFile(inkManagerPath, JSON.stringify(inkManager), "utf8");
    mocks.generateBookPdf.mockResolvedValue({ pdfPath: sourcePdf, totalPdfPages: 1, bytes: 9 });

    await renderPubxbook({
      book: resolve("tmp/book.pubxbook"),
      out: join(dir, "out.pdf"),
      companyUid: "comp-1",
      titleUid: null,
      cropMarks: true,
      bleedMarks: false,
      useRegistrationMarks: true,
      inkManagerJson: inkManagerPath,
    });

    expect(mocks.generateBookPdf).toHaveBeenCalledWith(expect.objectContaining({
      printMarks: {
        cropMarks: true,
        bleedMarks: false,
        useRegistrationColorSpace: true,
      },
      inkManager,
    }));
  });

  it("rejects malformed JSON and invalid ink manager schema", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pubxbook-cli-bad-ink-"));
    tempDirs.push(dir);
    const malformedPath = join(dir, "malformed.json");
    const invalidPath = join(dir, "invalid.json");
    await writeFile(malformedPath, "{not-json", "utf8");
    await writeFile(
      invalidPath,
      JSON.stringify({ allSpotsToProcess: "yes", inks: { SpotA: { solidity: 2 } } }),
      "utf8",
    );
    const base = {
      book: resolve("tmp/book.pubxbook"),
      out: join(dir, "out.pdf"),
      companyUid: "comp-1",
      titleUid: null,
    };
    await expect(renderPubxbook({ ...base, inkManagerJson: malformedPath })).rejects.toThrow();
    await expect(renderPubxbook({ ...base, inkManagerJson: invalidPath })).rejects.toThrow();
    expect(mocks.generateBookPdf).not.toHaveBeenCalled();
  });
});
