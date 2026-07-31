import { prisma } from '@paper-gen/db';
import type { PrintStatus } from '@paper-gen/db';
import { createLogger } from '@paper-gen/core';
import type { PrintControlTarget } from './print-control.js';

const logger = createLogger('OutputTarget');

type OutputTarget = {
  type: 'LOCAL' | 'FTP';
  filename: string;
};

export const parseOutputTarget = (raw: unknown): OutputTarget | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (obj['type'] !== 'LOCAL' && obj['type'] !== 'FTP') return null;
  if (typeof obj['filename'] !== 'string') return null;
  return { type: obj['type'] as 'LOCAL' | 'FTP', filename: obj['filename'] };
};

const pad2 = (n: number | string): string => String(n).padStart(2, '0');

export const buildFilename = (target: PrintControlTarget, template: string): string => {
  const yyyy = target.pubDate.slice(0, 4);
  const mm = target.pubDate.slice(4, 6);
  const dd = target.pubDate.slice(6, 8);

  return template
    .replace(/%YYYY/g, yyyy)
    .replace(/%MM/g, mm)
    .replace(/%DD/g, dd)
    .replace(/%M/g, pad2(target.mediaId))
    .replace(/%P/g, pad2(target.page))
    .replace(/%A/g, target.adRegionCode ?? '__')
    .replace(/%R/g, target.regionCode)
    .replace(/%E/g, pad2(target.editionId))
    .replace(/%S/g, target.sectionCode);
};

export const updateStatus = async (
  uid: string,
  status: PrintStatus,
  version: number,
  extra?: { pdfAt?: Date; psAt?: Date },
): Promise<void> => {
  await prisma.printControl.update({
    where: { uid, version },
    data: { status, ...extra },
  });
};

export const updateStatusWithError = async (uid: string, version: number): Promise<void> => {
  try {
    await prisma.printControl.update({
      where: { uid, version },
      data: { status: 'ERROR' },
    });
  } catch (err) {
    logger.error('Failed to set ERROR status', { uid, error: err });
  }
};

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));