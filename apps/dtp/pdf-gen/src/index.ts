import { createLogger, readIntEnv } from "@publix/core";
import { prisma } from "@publix/dtp-db";
import { claimNextJob, reapStaleJobs, runClaimedJob } from "./daemon/output-job-worker.js";

const logger = createLogger("dtp-pdf-gen");

const WORKER_ID = process.env.DTP_PDFGEN_WORKER_ID || "dtp-pdf-gen-1";
const POLL_INTERVAL_MS = readIntEnv("DTP_PDFGEN_POLL_INTERVAL_MS", 2000);
const HEARTBEAT_INTERVAL_MS = readIntEnv("DTP_PDFGEN_HEARTBEAT_INTERVAL_MS", 30000);
const REAPER_INTERVAL_MS = readIntEnv("DTP_PDFGEN_REAPER_INTERVAL_MS", 60000);
const REAPER_THRESHOLD_MS = readIntEnv("DTP_PDFGEN_REAPER_THRESHOLD_MS", 300000);

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const main = async (): Promise<void> => {
  await prisma.$connect();
  logger.log("DTP pdf-gen worker started", { workerId: WORKER_ID });

  let stopping = false;
  let currentJob: Promise<void> | null = null;

  const reaperTimer = setInterval(() => {
    if (stopping) return;
    void reapStaleJobs(Math.max(1, Math.floor(REAPER_THRESHOLD_MS / 1000)))
      .then((count) => {
        if (count > 0) logger.log("Reaped stale output jobs", { count });
      })
      .catch((error: unknown) => logger.error("Reaper failed", { error }));
  }, REAPER_INTERVAL_MS);

  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    clearInterval(reaperTimer);
    if (currentJob !== null) {
      await currentJob.catch((error: unknown) => {
        logger.warn("Shutdown while current job was failing", { error });
      });
    }
    await prisma.$disconnect();
    logger.log("DTP pdf-gen worker stopped", { workerId: WORKER_ID });
    process.exit(0);
  };
  process.on("SIGTERM", () => {
    void shutdown();
  });
  process.on("SIGINT", () => {
    void shutdown();
  });

  while (!stopping) {
    try {
      const job = await claimNextJob(WORKER_ID);
      if (job === null) {
        await sleep(POLL_INTERVAL_MS);
        continue;
      }
      currentJob = runClaimedJob(job, { workerId: WORKER_ID, heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS });
      await currentJob;
      currentJob = null;
    } catch (error) {
      logger.error("Worker loop error", { error });
      await sleep(POLL_INTERVAL_MS);
    }
  }
};

main().catch((error: unknown) => {
  logger.error("DTP pdf-gen worker crashed", { error });
  process.exit(1);
});
