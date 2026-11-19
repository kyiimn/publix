import { describe, expect, it } from "vitest";
import {
  LAYOUT_CLOSE_MCP_DISABLED,
  LAYOUT_CLOSE_SCOPE_MISMATCH,
  LAYOUT_CLOSE_UNAUTHORIZED,
  resolveHelloRejection,
} from "./layout-session-access";

describe("resolveHelloRejection", () => {
  it("rejects an out-of-scope hello with 4003 even when the MCP limit is disabled", () => {
    expect(resolveHelloRejection(false, 0)).toEqual({
      reason: "AGENT_SCOPE_MISMATCH",
      code: LAYOUT_CLOSE_SCOPE_MISMATCH,
    });
    expect(resolveHelloRejection(false, -1)).toEqual({
      reason: "AGENT_SCOPE_MISMATCH",
      code: LAYOUT_CLOSE_SCOPE_MISMATCH,
    });
  });

  it("rejects an owned hello with 4004 when the company MCP limit is disabled", () => {
    expect(resolveHelloRejection(true, -1)).toEqual({
      reason: "MCP_DISABLED",
      code: LAYOUT_CLOSE_MCP_DISABLED,
    });
  });

  it("allows registration for owned layouts with an enabled limit", () => {
    expect(resolveHelloRejection(true, 0)).toBeNull();
    expect(resolveHelloRejection(true, 7)).toBeNull();
  });
});

describe("layout session close codes", () => {
  it("exposes the expected close codes", () => {
    expect(LAYOUT_CLOSE_UNAUTHORIZED).toBe(4001);
    expect(LAYOUT_CLOSE_SCOPE_MISMATCH).toBe(4003);
    expect(LAYOUT_CLOSE_MCP_DISABLED).toBe(4004);
  });

  it("keeps the close codes distinct", () => {
    const codes = [
      LAYOUT_CLOSE_UNAUTHORIZED,
      LAYOUT_CLOSE_SCOPE_MISMATCH,
      LAYOUT_CLOSE_MCP_DISABLED,
    ];
    expect(new Set(codes).size).toBe(codes.length);
  });
});
