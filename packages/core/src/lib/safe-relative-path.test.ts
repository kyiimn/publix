import { describe, expect, it } from "vitest";
import { resolveSafeRelativePath } from "./safe-relative-path.js";

describe("resolveSafeRelativePath", () => {
  it("normalizes clean relative POSIX paths", () => {
    expect(resolveSafeRelativePath("docs/ch1.json")).toBe("docs/ch1.json");
    expect(resolveSafeRelativePath("./docs/./ch1.json")).toBe("docs/ch1.json");
  });

  it("rejects traversal, absolute paths, schemes, backslashes, null bytes, and empty paths", () => {
    expect(() => resolveSafeRelativePath("../secret.json")).toThrow(/traversal/);
    expect(() => resolveSafeRelativePath("a/../../b.json")).toThrow(/traversal/);
    expect(() => resolveSafeRelativePath("/etc/passwd")).toThrow(/absolute/);
    expect(() => resolveSafeRelativePath("file:///etc/passwd")).toThrow(/colon/);
    expect(() => resolveSafeRelativePath("http://evil.com/x")).toThrow(/colon/);
    expect(() => resolveSafeRelativePath("C:/win.json")).toThrow(/colon/);
    expect(() => resolveSafeRelativePath("a\\b.json")).toThrow(/backslash/);
    expect(() => resolveSafeRelativePath("a\0b.json")).toThrow(/null byte/);
    expect(() => resolveSafeRelativePath(".")).toThrow(/empty/);
    expect(() => resolveSafeRelativePath("./.")).toThrow(/empty/);
    expect(() => resolveSafeRelativePath("docs/")).toThrow(/trailing slash/);
    expect(() => resolveSafeRelativePath("")).toThrow(/empty/);
  });
});
