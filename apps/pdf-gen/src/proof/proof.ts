import { createLogger } from '@paper-gen/core';
import { prisma } from '@paper-gen/db';
import type { ProofPrintPageType, ProofPrintStatus } from '@paper-gen/db';
import { buildStoragePath } from '@paper-gen/storage';
import type { DocumentData } from 'layout-element/engine';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { generateDocumentPdf } from '../document-pdf/index.js';
import { printProof } from './print-proof.js';
import { sleep } from '../lib/sleep.js';
import { storage } from '../lib/storage.js';

const logger = createLogger('Proof');

const POLL_INTERVAL_MS = 30_000;

type ProofPrintTarget = {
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

const generateProofPdf = async (target: ProofPrintTarget): Promise<Buffer> => {
  const snapshot = await readProofSnapshot(target);
  const documentData = snapshot as DocumentData;

  const { pdfBuffer } = await generateDocumentPdf({
    companyUid: target.companyUid,
    documentData,
  });

  return pdfBuffer;
};

/**
 * Send a generated proof PDF to the target printer via CUPS and update the
 * ProofPrintControl status accordingly. The PDF buffer is written to a temp
 * file because CUPS `lp` accepts a file path, then removed after printing.
 *
 * @param target    - {@link ProofPrintTarget} with printer connection info.
 * @param pdfBuffer - Generated press PDF bytes.
 */
const deliverProofPdf = async (target: ProofPrintTarget, pdfBuffer: Buffer): Promise<void> => {
  const pdfFilePath = join(tmpdir(), `proof_${randomUUID()}.pdf`);
  await writeFile(pdfFilePath, pdfBuffer);

  try {
    const result = await printProof(
      {
        driver: target.printerDriver,
        type: target.printerType,
        ip: target.printerIp,
        port: target.printerPort,
        queueName: target.printerQueueName,
      },
      pdfFilePath,
    );

    if (result.ok) {
      await setProofStatus(target.uid, 'SUCCESS');
      logger.log('Proof PDF printed', { uid: target.uid, ip: target.printerIp, driver: target.printerDriver });
    } else {
      await setProofStatus(target.uid, 'ERROR');
      logger.error('Proof PDF print failed', { uid: target.uid, ip: target.printerIp, driver: target.printerDriver });
    }
  } finally {
    await unlink(pdfFilePath).catch((err: Error) => {
      logger.warn('Failed to remove temp proof PDF', { pdfFilePath, error: err.message });
    });
  }
};

const generateAndPrintProof = async (target: ProofPrintTarget): Promise<void> => {
  await setProofStatus(target.uid, 'PRESS_PDF_GEN');

  const pdfBuffer = await generateProofPdf(target);

  await setProofStatus(target.uid, 'PRINTING');
  await deliverProofPdf(target, pdfBuffer);
};

export const runProof = async (): Promise<void> => {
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