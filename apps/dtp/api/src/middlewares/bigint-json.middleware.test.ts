import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { bigintJsonMiddleware } from "./bigint-json.middleware";

const buildApp = () => {
  const app = express();
  app.use(bigintJsonMiddleware());
  app.post("/outbound", (_req, res) => {
    res.json({ bytes: 900719254740993n });
  });
  app.post("/inbound", (req, res) => {
    const body = req.body as { bytes: bigint };
    res.json({ bytes: body.bytes, isBigInt: typeof body.bytes === "bigint" });
  });
  app.post("/plain", (_req, res) => {
    res.json({ name: "dtp", count: 2, nested: { ok: true } });
  });
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const error = err as { status?: number; message?: string; code?: string };
    res.status(error.status ?? 500).json({
      ok: false,
      message: error.message ?? "Internal server error",
      ...(error.code !== undefined && { code: error.code }),
    });
  });
  return app;
};

describe("bigintJsonMiddleware", () => {
  it("serializes outbound BigInt values with the __bigint__ tag", async () => {
    const response = await request(buildApp())
      .post("/outbound")
      .set("Content-Type", "application/json")
      .send("{}");

    expect(response.status).toBe(200);
    expect(response.text).toContain('{"bytes":{"__bigint__":"900719254740993"}}');
  });

  it("revives tagged inbound objects into bigint values", async () => {
    const response = await request(buildApp())
      .post("/inbound")
      .set("Content-Type", "application/json")
      .send('{"bytes":{"__bigint__":"900719254740993"}}');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      bytes: { __bigint__: "900719254740993" },
      isBigInt: true,
    });
  });

  it("keeps plain JSON serialization unchanged", async () => {
    const response = await request(buildApp())
      .post("/plain")
      .set("Content-Type", "application/json")
      .send("{}");

    expect(response.status).toBe(200);
    expect(response.text).toBe('{"name":"dtp","count":2,"nested":{"ok":true}}');
  });

  it("rejects malformed JSON bodies with 400 instead of an empty body", async () => {
    const response = await request(buildApp())
      .post("/inbound")
      .set("Content-Type", "application/json")
      .send("{not-json");

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
    expect(response.body.ok).toBe(false);
  });

  it("accepts structured JSON media types and rejects oversized bodies", async () => {
    const structured = await request(buildApp())
      .post("/inbound")
      .set("Content-Type", "application/vnd.publix+json; charset=utf-8")
      .send('{"bytes":{"__bigint__":"17"}}');
    expect(structured.status).toBe(200);
    expect(structured.body.isBigInt).toBe(true);

    const oversized = await request(buildApp())
      .post("/plain")
      .set("Content-Type", "application/json")
      .send(Buffer.alloc(25 * 1024 * 1024 + 1, 32));
    expect(oversized.status).toBe(413);
  });
});
