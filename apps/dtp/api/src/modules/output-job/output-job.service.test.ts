import * as bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { storage } from "@/lib/storage";
import { createApp } from "@/app";

const companyUids: string[] = [];
let companyUid = "";
let titleUid = "";
let editionUid = "";
let outputUid = "";
let outputAgent: ReturnType<typeof request.agent>;
let viewerAgent: ReturnType<typeof request.agent>;

const password = "password-1234";

const makeUserWithRole = async (
  label: string,
  role: "VIEWER" | "OUTPUT" | null,
): Promise<{ uid: string; loginId: string; agent: ReturnType<typeof request.agent> }> => {
  const loginId = `${label}-${randomUUID()}`;
  const row = await prisma.user.create({
    data: {
      companyUid,
      loginId,
      password: await bcrypt.hash(password, 4),
      name: label,
      companyRole: "MEMBER",
    },
  });
  if (role !== null) {
    await prisma.roleAssignment.create({
      data: { companyUid, userUid: row.uid, titleUid, role },
    });
  }
  const agent = request.agent(createApp());
  const login = await agent.post("/auth/login").send({ loginId, password });
  expect(login.status).toBe(200);
  return { uid: row.uid, loginId, agent };
};

beforeAll(async () => {
  const company = await prisma.company.create({ data: { name: `OutputJob Test ${randomUUID()}` } });
  companyUid = company.uid;
  companyUids.push(company.uid);
  await prisma.companyLimit.create({ data: { companyUid } });
  const title = await prisma.title.create({ data: { companyUid, name: `Output Title ${randomUUID()}` } });
  titleUid = title.uid;
  const edition = await prisma.edition.create({
    data: { companyUid, titleUid, name: `Output Edition ${randomUUID()}`, status: "PUBLISHED" },
  });
  editionUid = edition.uid;

  const output = await makeUserWithRole("output", "OUTPUT");
  outputUid = output.uid;
  outputAgent = output.agent;
  const viewer = await makeUserWithRole("viewer", "VIEWER");
  viewerAgent = viewer.agent;
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("output-job module", () => {
  it("serializes bigint bytes with the __bigint__ tag on GET", async () => {
    const job = await prisma.outputJob.create({
      data: {
        companyUid,
        editionUid,
        targetType: "DOCUMENT",
        status: "COMPLETED",
        progress: 100,
        totalPdfPages: 2,
        bytes: 900719254740993n,
        pdfStorageUid: "book-pdf/placeholder.pdf",
      },
    });

    const response = await viewerAgent.get(`/output-jobs/${job.uid}`);
    expect(response.status).toBe(200);
    expect(response.text).toContain('"__bigint__":"900719254740993"');
    expect(response.body.data.bytes).toEqual({ __bigint__: "900719254740993" });
    expect(response.body.data.totalPdfPages).toBe(2);
  });

  it("downloads a completed PDF for OUTPUT roles, rejects VIEWER with 403, and rejects QUEUED with 409", async () => {
    const pdfBuffer = Buffer.from("%PDF-1.4\n%%EOF\n");
    const pdfStorageUid = await storage.save("dtp-book-pdf", companyUid, randomUUID(), pdfBuffer, "pdf", {
      createdAt: new Date(),
    });
    const completed = await prisma.outputJob.create({
      data: {
        companyUid,
        editionUid,
        targetType: "DOCUMENT",
        status: "COMPLETED",
        pdfStorageUid,
        bytes: BigInt(pdfBuffer.length),
      },
    });

    const ok = await outputAgent.get(`/output-jobs/${completed.uid}/download`);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toContain("application/pdf");
    expect(ok.headers["content-disposition"]).toBe(
      `attachment; filename="${completed.uid}.pdf"`,
    );

    const forbidden = await viewerAgent.get(`/output-jobs/${completed.uid}/download`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe(ErrorCode.ROLE_DENIED);

    const queued = await prisma.outputJob.create({
      data: { companyUid, editionUid, targetType: "DOCUMENT", status: "QUEUED" },
    });
    const conflict = await outputAgent.get(`/output-jobs/${queued.uid}/download`);
    expect(conflict.status).toBe(409);
  });

  it("cancels QUEUED jobs and rejects RUNNING jobs with 409", async () => {
    const queued = await prisma.outputJob.create({
      data: {
        companyUid,
        editionUid,
        targetType: "DOCUMENT",
        status: "QUEUED",
        createdUserUid: outputUid,
      },
    });
    const cancelled = await outputAgent.post(`/output-jobs/${queued.uid}/cancel`).send({});
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("CANCELLED");
    const log = await prisma.log.findFirst({ where: { entityUid: queued.uid, action: "CANCEL" } });
    expect(log).not.toBeNull();

    const running = await prisma.outputJob.create({
      data: {
        companyUid,
        editionUid,
        targetType: "DOCUMENT",
        status: "RUNNING",
        createdUserUid: outputUid,
      },
    });
    const rejected = await outputAgent.post(`/output-jobs/${running.uid}/cancel`).send({});
    expect(rejected.status).toBe(409);
    expect(rejected.body.code).toBe(ErrorCode.OUTPUT_JOB_NOT_CANCELABLE);
  });

  it("allows only one concurrent cancellation of a QUEUED job", async () => {
    const queued = await prisma.outputJob.create({
      data: {
        companyUid,
        editionUid,
        targetType: "DOCUMENT",
        status: "QUEUED",
        createdUserUid: outputUid,
      },
    });
    const [first, second] = await Promise.all([
      outputAgent.post(`/output-jobs/${queued.uid}/cancel`).send({}),
      outputAgent.post(`/output-jobs/${queued.uid}/cancel`).send({}),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect((await prisma.outputJob.findUniqueOrThrow({ where: { uid: queued.uid } })).status).toBe("CANCELLED");
  });
});
