import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseArgs } from "./render-pubxbook-cli.js";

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
