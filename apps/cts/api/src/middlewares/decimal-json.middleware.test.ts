import { describe, expect, it } from "vitest";
import type { Request, Response } from "express";
import { Prisma } from "@publix/cts-db";
import { decimalJsonMiddleware } from "./decimal-json.middleware";

type JsonCall = { body: unknown };

const createMockRes = (): { res: Response; calls: JsonCall[] } => {
  const calls: JsonCall[] = [];
  const res = {
    json(body: unknown): Response {
      calls.push({ body });
      return res as unknown as Response;
    },
  } as unknown as Response;
  return { res, calls };
};

describe("decimalJsonMiddleware", () => {
  it("Prisma.Decimal을 number로 변환한다", () => {
    const { res, calls } = createMockRes();
    decimalJsonMiddleware()({} as Request, res, () => {});

    res.json({ width: new Prisma.Decimal("123.5") });

    expect(calls[0]?.body).toEqual({ width: 123.5 });
  });

  it("중첩 구조의 Decimal도 재귀 변환한다", () => {
    const { res, calls } = createMockRes();
    decimalJsonMiddleware()({} as Request, res, () => {});

    res.json({ items: [{ height: new Prisma.Decimal("45.2") }], total: 1 });

    expect(calls[0]?.body).toEqual({ items: [{ height: 45.2 }], total: 1 });
  });

  it("Date를 원본 그대로 유지한다 — 날짜가 {}로 붕괴되지 않는다", () => {
    const { res, calls } = createMockRes();
    decimalJsonMiddleware()({} as Request, res, () => {});

    const createdAt = new Date("2026-09-04T01:02:03.000Z");
    res.json({ items: [{ uid: "a", createdAt }] });

    const body = calls[0]?.body as { items: { createdAt: Date }[] };
    expect(body.items[0]?.createdAt).toBeInstanceOf(Date);
    expect(body.items[0]?.createdAt.getTime()).toBe(createdAt.getTime());
    expect(JSON.stringify(body)).toBe(
      '{"items":[{"uid":"a","createdAt":"2026-09-04T01:02:03.000Z"}]}',
    );
  });

  it("Date와 Decimal이 혼재해도 각각 올바르게 변환한다", () => {
    const { res, calls } = createMockRes();
    decimalJsonMiddleware()({} as Request, res, () => {});

    const updatedAt = new Date("2026-09-04T05:06:07.000Z");
    res.json({ createdAt: updatedAt, width: new Prisma.Decimal("10.5") });

    const body = calls[0]?.body as { createdAt: Date; width: number };
    expect(body.createdAt).toBeInstanceOf(Date);
    expect(body.width).toBe(10.5);
  });
});