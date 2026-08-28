import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createLogger } from '@paper-gen/core';

const execFileAsync = promisify(execFile);
const logger = createLogger('PrintProof');

const QUEUE_POLL_INTERVAL_MS = 800;

/**
 * CUPS target for a proof print — everything needed to build a device URI
 * and register an ephemeral CUPS queue.
 *
 * @property driver    - CUPS driver name from `PrinterDriver.driver` (e.g. "everywhere", "Canon iR-ADV C5535").
 * @property type      - Network protocol from `PrinterInfo.type` (JetDirect | IPP | LPD).
 * @property ip        - Printer IP address.
 * @property port      - Printer port number.
 * @property queueName - LPD remote queue name. Required when `type` is LPD.
 */
export type CupsPrinterTarget = {
  driver: string;
  type: 'JetDirect' | 'IPP' | 'LPD';
  ip: string;
  port: number;
  queueName: string | null;
};

/**
 * Result of a CUPS print attempt.
 *
 * @property ok       - Whether the job was spooled to the printer.
 * @property protocol - Protocol used to build the device URI.
 */
export type PrintProofResult = {
  ok: boolean;
  protocol: 'JetDirect' | 'IPP' | 'LPD';
};

/**
 * Build a CUPS device URI from the printer's protocol, IP, and port.
 *
 * - JetDirect → `socket://{ip}:{port}`
 * - IPP       → `ipp://{ip}:{port}/ipp/print`
 * - LPD       → `lpd://{ip}:{port}/{queueName}` (remote queue name required)
 *
 * @param target - {@link CupsPrinterTarget} resolved from `PrinterInfo` + `PrinterInfo.type`.
 * @returns The CUPS device URI string.
 * @throws Error when `type` is LPD but `queueName` is missing.
 */
const buildDeviceUri = (target: CupsPrinterTarget): string => {
  switch (target.type) {
    case 'JetDirect':
      return `socket://${target.ip}:${target.port}`;
    case 'IPP':
      return `ipp://${target.ip}:${target.port}/ipp/print`;
    case 'LPD':
      if (target.queueName === null || target.queueName.length === 0) {
        throw new Error('LPD printing requires a remote queue name');
      }
      return `lpd://${target.ip}:${target.port}/${target.queueName}`;
  }
};

/**
 * Print a PDF file via CUPS using an ephemeral (one-off) queue.
 *
 * Routine: register a temporary queue with `lpadmin -p {queue} -v {uri} -E -m {driver}`
 * → submit the file with `lp -o fit-to-page` (scale content to the paper size)
 * → poll `lpstat` until the job leaves the spool
 * → always remove the queue with `lpadmin -x`. The queue name is a random UUID
 * fragment to avoid concurrent-name collisions.
 *
 * @param target       - {@link CupsPrinterTarget} (driver, protocol, ip, port).
 * @param pdfFilePath  - Absolute path of the PDF file to print.
 * @param timeoutMs    - Max wait for spool completion (default 30s).
 * @returns {@link PrintProofResult} indicating whether the job was spooled.
 *
 * @example
 * ```ts
 * const result = await printProof(
 *   { driver: 'everywhere', type: 'IPP', ip: '192.168.0.50', port: 631 },
 *   '/tmp/proof.pdf',
 * );
 * ```
 */
export const printProof = async (
  target: CupsPrinterTarget,
  pdfFilePath: string,
  timeoutMs: number = 30_000,
): Promise<PrintProofResult> => {
  const deviceUri = buildDeviceUri(target);
  const queueName = `tmp_${randomUUID().split('-')[0]}`;

  try {
    logger.log('Registering ephemeral CUPS queue', { queueName, deviceUri, driver: target.driver });
    await execFileAsync('lpadmin', ['-p', queueName, '-v', deviceUri, '-E', '-m', target.driver]);

    const { stdout: lpStdout } = await execFileAsync('lp', ['-d', queueName, '-o', 'fit-to-page', pdfFilePath]);
    const jobIdMatch = lpStdout.match(new RegExp(`${queueName}-\\d+`));
    const jobId = jobIdMatch ? jobIdMatch[0] : null;

    if (jobId === null) {
      throw new Error(`Failed to extract job id from lp output: ${lpStdout}`);
    }
    logger.log('Print job submitted', { queueName, jobId });

    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      try {
        const { stdout: statOut } = await execFileAsync('lpstat', ['-o', queueName]);
        if (!statOut.includes(jobId)) {
          break; // queue drained — job transferred to the printer
        }
      } catch {
        break; // queue fully emptied — lpstat errors when nothing is left
      }
      await new Promise((resolve) => setTimeout(resolve, QUEUE_POLL_INTERVAL_MS));
    }

    logger.log('Print job completed', { queueName, jobId });
    return { ok: true, protocol: target.type };
  } catch (error) {
    logger.error('CUPS print failed', { queueName, deviceUri, driver: target.driver, error });
    return { ok: false, protocol: target.type };
  } finally {
    await execFileAsync('lpadmin', ['-x', queueName]).catch((err: Error) => {
      logger.warn('Failed to remove ephemeral CUPS queue', { queueName, error: err.message });
    });
  }
};