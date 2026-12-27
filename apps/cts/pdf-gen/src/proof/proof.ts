import { createLogger, quietUnlinkAsync } from '@publix/core';
import { prisma, type ProofPrintPageType, type ProofPrintStatus } from '@publix/cts-db';
import { buildStoragePath } from '@publix/cts-storage';
import type { DocumentData } from 'layout-element/engine';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generateDocumentPdf } from '../document-pdf/index.js';
import { printProof, EPHEMERAL_QUEUE_PREFIX } from './print-proof.js';
import { sleep } from '../lib/sleep.js';
import { storage } from '../lib/storage.js';

const execFileAsync = promisify(execFile);
const logger = createLogger('Proof');

const POLL_INTERVAL_MS = 30_000;

export type ProofPrintTarget = {
  uid: string;
  pageType: ProofPrintPageType;
  targetUid: string;
  mediaUid: string;
  companyUid: string;
  printerUid: string;
  printerDriver: string;
  printerIp: string;
  printerPort: number;
  printerType: 'JetDirect' | 'IPP' | 'LPD';
  printerQueueName: string | null;
  createdAt: Date;
};

/**
 * Read the proof-print snapshot JSON from storage and parse it into DocumentData.
 *
 * Path: `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`
 * (date partition derived from ProofPrintControl.createdAt)
 *
 * @param target - The {@link ProofPrintTarget} from {@link fetchProofPrintControl}.
 * @returns The parsed DocumentData.
 * @throws Error when the snapshot file does not exist or contains invalid JSON.
 */
const readProofSnapshot = async (target: ProofPrintTarget): Promise<unknown> => {
  const relativePath = buildStoragePath(
    'proof-print',
    target.companyUid,
    target.uid,
    'json',
    { createdAt: target.createdAt },
  );

  const buffer = await storage.read(relativePath);
  logger.log('Proof snapshot loaded', { relativePath, size: buffer.length });
  return JSON.parse(buffer.toString('utf-8')) as unknown;
};

const setProofStatus = async (uid: string, status: ProofPrintStatus): Promise<void> => {
  await prisma.proofPrintControl.update({
    where: { uid },
    data: { status },
  });
};

const setProofStatusWithError = async (uid: string): Promise<void> => {
  try {
    await setProofStatus(uid, 'ERROR');
  } catch (err) {
    logger.error('Failed to set proof ERROR status', { uid, error: err });
  }
};

const generateProofPdf = async (target: ProofPrintTarget): Promise<string> => {
  const snapshot = await readProofSnapshot(target);
  const pageData = snapshot as DocumentData;

  const { pdfPath } = await generateDocumentPdf({
    companyUid: target.companyUid,
    pageData,
  });

  return pdfPath;
};

/**
 * Sends a generated proof PDF directly to the target printer via CUPS and
 * updates the ProofPrintControl status accordingly. The caller owns cleanup of
 * `pdfPath` after this function settles.
 *
 * @param target - {@link ProofPrintTarget} with printer connection info.
 * @param pdfPath - Generated press PDF file path (temp directory).
 * @returns Nothing after updating the proof status.
 * @throws Propagates status-update failures; CUPS failures are mapped to `ERROR` status.
 */
export const deliverProofPdf = async (target: ProofPrintTarget, pdfPath: string): Promise<void> => {
  const result = await printProof(
    {
      driver: target.printerDriver,
      type: target.printerType,
      ip: target.printerIp,
      port: target.printerPort,
      queueName: target.printerQueueName,
    },
    pdfPath,
  );

  if (result.ok) {
    await setProofStatus(target.uid, 'SUCCESS');
    logger.log('Proof PDF printed', { uid: target.uid, ip: target.printerIp, driver: target.printerDriver });
  } else {
    await setProofStatus(target.uid, 'ERROR');
    logger.error('Proof PDF print failed', { uid: target.uid, ip: target.printerIp, driver: target.printerDriver });
  }
};

/**
 * Generates a proof PDF, sends it to the printer, and always removes the
 * temporary generated PDF afterwards (both success and failure paths).
 *
 * @param target - {@link ProofPrintTarget} describing the proof job.
 * @returns Nothing after printing and cleanup complete.
 * @throws Propagates snapshot, rendering, status, or printing failures after cleanup.
 */
export const generateAndPrintProof = async (target: ProofPrintTarget): Promise<void> => {
  await setProofStatus(target.uid, 'PRESS_PDF_GEN');

  const pdfPath = await generateProofPdf(target);
  try {
    await setProofStatus(target.uid, 'PRINTING');
    await deliverProofPdf(target, pdfPath);
  } finally {
    await quietUnlinkAsync(pdfPath);
  }
};

/**
 * Remove orphaned ephemeral proof queues left behind by a previous process
 * that was killed before its `finally` cleanup could run (SIGKILL, power loss,
 * crash between submit and `lpadmin -x`).
 *
 * Our queues all carry the reserved `tmp_` name prefix (see {@link printProof}),
 * so only those are removed — user-created CUPS queues are untouched. Errors
 * on a single queue are logged and skipped so one bad queue cannot prevent
 * worker startup.
 *
 * Queue names follow `tmp_{8-hex}`; CUPS destination names are case-sensitive,
 * so the exact prefix match is sufficient.
 *
 * @returns Number of orphaned queues removed.
 * @throws Nothing — CUPS being unavailable only logs a warning and returns 0.
 *
 * @example
 * ```ts
 * // At worker startup:
 * const removed = await removeOrphanedQueues();
 * logger.log(`Removed ${removed} orphaned tmp_ queues`);
 * ```
 */
const removeOrphanedQueues = async (): Promise<number> => {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync('lpstat', ['-p']));
  } catch (error) {
    logger.warn('Skipping orphaned-queue cleanup: lpstat -p failed', { error: error as Error });
    return 0;
  }

  const orphanedQueues = stdout
    .split('\n')
    // lpstat -p line: `printer <name> is idle. ...` / `printer <name> disabled since ...`
    .map((line) => /^printer\s+(\S+)\s/.exec(line)?.[1] ?? null)
    .filter((name): name is string => name !== null && name.startsWith(EPHEMERAL_QUEUE_PREFIX));
  if (orphanedQueues.length === 0) {
    return 0;
  }

  let removed = 0;
  for (const queueName of orphanedQueues) {
    try {
      await execFileAsync('lpadmin', ['-x', queueName]);
      removed += 1;
      logger.log('Removed orphaned ephemeral CUPS queue', { queueName });
    } catch (error) {
      logger.warn('Failed to remove orphaned ephemeral CUPS queue', { queueName, error: error as Error });
    }
  }
  logger.log('Orphaned queue cleanup finished', { removed, found: orphanedQueues.length });
  return removed;
};

export const runProof = async (): Promise<void> => {
  await removeOrphanedQueues();
  for (;;) {
    const target = await fetchProofPrintControl();
    if (target === null) {
      logger.log('No pending proof work. Waiting 30s...');
      await sleep(POLL_INTERVAL_MS);
      continue;
    }

    try {
      await generateAndPrintProof(target);
    } catch (error) {
      logger.error('Proof print generation failed', { uid: target.uid, error });
      await setProofStatusWithError(target.uid);
    }
  }
};

const fetchProofPrintControl = async (): Promise<ProofPrintTarget | null> => {
  const row = await prisma.proofPrintControl.findFirst({
    where: { status: 'INIT' },
    orderBy: { createdAt: 'asc' },
    include: {
      printer: {
        select: {
          ip: true,
          port: true,
          type: true,
          queueName: true,
          printerDriver: {
            select: {
              driver: true,
            },
          },
        },
      },
      media: {
        select: {
          companyUid: true,
        },
      },
    },
    take: 1,
  });

  if (row === null) {
    logger.log('No ProofPrintControl rows to process', { status: 'INIT' });
    return null;
  }

  return {
    uid: row.uid,
    pageType: row.pageType,
    targetUid: row.targetUid,
    mediaUid: row.mediaUid,
    companyUid: row.media.companyUid,
    printerUid: row.printerUid,
    printerDriver: row.printer.printerDriver.driver,
    printerIp: row.printer.ip,
    printerPort: row.printer.port,
    printerType: row.printer.type,
    printerQueueName: row.printer.queueName,
    createdAt: row.createdAt,
  };
};