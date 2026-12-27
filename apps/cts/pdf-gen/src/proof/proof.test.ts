import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProofPrintTarget } from './proof.js';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  findFirst: vi.fn(),
  read: vi.fn(),
  generateDocumentPdf: vi.fn(),
  printProof: vi.fn(),
}));

vi.mock('@publix/cts-db', () => ({
  prisma: {
    proofPrintControl: {
      update: mocks.update,
      findFirst: mocks.findFirst,
    },
  },
}));

vi.mock('@publix/cts-storage', () => ({
  buildStoragePath: () => 'proof-print/company/2026/12/27/pc-proof-1.json',
}));

vi.mock('../document-pdf/index.js', () => ({
  generateDocumentPdf: mocks.generateDocumentPdf,
}));

vi.mock('./print-proof.js', () => ({
  printProof: mocks.printProof,
  EPHEMERAL_QUEUE_PREFIX: 'tmp_',
}));

vi.mock('../lib/storage.js', () => ({
  storage: {
    read: mocks.read,
  },
}));

vi.mock('../lib/sleep.js', () => ({
  sleep: vi.fn(),
}));

const { generateAndPrintProof } = await import('./proof.js');

let tempRoot: string;

const makeTarget = (): ProofPrintTarget => ({
  uid: 'pc-proof-1',
  pageType: 'PAGE_LAYOUT',
  targetUid: 'target-1',
  mediaUid: 'media-1',
  companyUid: 'company-1',
  printerUid: 'printer-1',
  printerDriver: 'everywhere',
  printerIp: '192.168.0.50',
  printerPort: 631,
  printerType: 'IPP',
  printerQueueName: null,
  createdAt: new Date('2026-12-27T00:00:00Z'),
});

const statusHistory = (): string[] =>
  mocks.update.mock.calls.map((call: unknown[]) => {
    const arg = call[0] as { data?: { status?: string } };
    return arg.data?.status ?? '';
  });

beforeEach(async () => {
  vi.resetAllMocks();
  tempRoot = await mkdtemp(join(tmpdir(), 'publix-proof-test-'));
  mocks.update.mockResolvedValue(undefined);
  mocks.read.mockResolvedValue(Buffer.from('{}'));
  mocks.printProof.mockResolvedValue({ ok: true, protocol: 'IPP' });
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

describe('generateAndPrintProof', () => {
  it('prints the generated PDF path directly, sets SUCCESS, and removes the temporary PDF', async () => {
    const pdfPath = join(tempRoot, `proof_${Date.now()}.pdf`);
    await writeFile(pdfPath, '%PDF-1.7');
    mocks.generateDocumentPdf.mockResolvedValue({ pdfPath, pageCount: 1 });

    await generateAndPrintProof(makeTarget());

    expect(mocks.printProof).toHaveBeenCalledTimes(1);
    expect(mocks.printProof).toHaveBeenCalledWith(
      {
        driver: 'everywhere',
        type: 'IPP',
        ip: '192.168.0.50',
        port: 631,
        queueName: null,
      },
      pdfPath,
    );
    expect(statusHistory()).toEqual(['PRESS_PDF_GEN', 'PRINTING', 'SUCCESS']);
    expect(existsSync(pdfPath)).toBe(false);
  });

  it('removes the temporary PDF and sets ERROR when printProof reports failure', async () => {
    const pdfPath = join(tempRoot, `proof_${Date.now()}.pdf`);
    await writeFile(pdfPath, '%PDF-1.7');
    mocks.generateDocumentPdf.mockResolvedValue({ pdfPath, pageCount: 1 });
    mocks.printProof.mockResolvedValue({ ok: false, protocol: 'IPP' });

    await generateAndPrintProof(makeTarget());

    expect(statusHistory()).toEqual(['PRESS_PDF_GEN', 'PRINTING', 'ERROR']);
    expect(existsSync(pdfPath)).toBe(false);
  });

  it('removes the temporary PDF when printProof throws', async () => {
    const pdfPath = join(tempRoot, `proof_${Date.now()}.pdf`);
    await writeFile(pdfPath, '%PDF-1.7');
    mocks.generateDocumentPdf.mockResolvedValue({ pdfPath, pageCount: 1 });
    mocks.printProof.mockRejectedValue(new Error('cups unavailable'));

    await expect(generateAndPrintProof(makeTarget())).rejects.toThrow('cups unavailable');

    expect(statusHistory()).toEqual(['PRESS_PDF_GEN', 'PRINTING']);
    expect(existsSync(pdfPath)).toBe(false);
  });

  it('removes the temporary PDF when status update before printing fails', async () => {
    const pdfPath = join(tempRoot, `proof_${Date.now()}.pdf`);
    await writeFile(pdfPath, '%PDF-1.7');
    mocks.generateDocumentPdf.mockResolvedValue({ pdfPath, pageCount: 1 });
    mocks.update
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('database unavailable'));

    await expect(generateAndPrintProof(makeTarget())).rejects.toThrow('database unavailable');

    expect(mocks.printProof).not.toHaveBeenCalled();
    expect(existsSync(pdfPath)).toBe(false);
  });
});
