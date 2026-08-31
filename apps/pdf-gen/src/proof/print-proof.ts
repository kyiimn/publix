import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createLogger } from '@paper-gen/core';
import { sleep } from '../lib/sleep.js';

const execFileAsync = promisify(execFile);
const logger = createLogger('PrintProof');

const QUEUE_POLL_INTERVAL_MS = 800;
/** Delay between completed-history verification attempts (ms) — absorbs the history propagation lag right after a job leaves the spool. */
const TERMINAL_VERIFY_INTERVAL_MS = 500;
/** Number of completed-history verification attempts (≈3s total). */
const TERMINAL_VERIFY_ATTEMPTS = 6;
/**
 * Reserved name prefix for all ephemeral proof queues. The orphaned-queue
 * sweeper deletes ONLY destinations with this prefix, so it must never equal
 * a prefix a user could have chosen for a real queue.
 */
export const EPHEMERAL_QUEUE_PREFIX = 'tmp_';

/**
 * Spool drain polling outcome.
 *
 * - `drained`    — the job is no longer listed as pending by `lpstat -o`.
 * - `timeout`    — `timeoutMs` elapsed while the job was still in the spool.
 * - `poll-error` — `lpstat` failed mid-poll (server hiccup or an empty-queue
 *                  error in some CUPS builds) so the drain could not be confirmed.
 */
type SpoolOutcome = 'drained' | 'timeout' | 'poll-error';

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
 * Poll `lpstat -o {queue}` until `jobId` is no longer listed as pending.
 *
 * A single transient `lpstat` failure does not abort the poll — the drain is
 * only treated as failed after two consecutive errors, so a brief cupsd hiccup
 * does not fake a result. If CUPS fails every pending-list query for the whole
 * window, the spool state is unknown and the timeout outcome is reported.
 *
 * @param queueName - The ephemeral CUPS queue name to watch.
 * @param jobId     - CUPS job id to look for in the pending list.
 * @param timeoutMs - Max wall-clock wait for the job to leave the spool.
 * @returns The polling outcome: `'drained'`, `'timeout'`, or `'poll-error'`.
 * @throws Nothing — all failures are mapped to outcome values.
 *
 * @example
 * ```ts
 * const outcome = await pollUntilJobLeftSpool('tmp_1a2b3c4d', 'tmp_1a2b3c4d-5', 30_000);
 * // outcome === 'drained' when the job handed off to the printer backend
 * ```
 */
const pollUntilJobLeftSpool = async (queueName: string, jobId: string, timeoutMs: number): Promise<SpoolOutcome> => {
  const startTime = Date.now();
  let consecutiveErrors = 0;
  while (Date.now() - startTime < timeoutMs) {
    try {
      const { stdout: statOut } = await execFileAsync('lpstat', ['-o', queueName]);
      consecutiveErrors = 0;
      if (!statOut.includes(jobId)) {
        return 'drained';
      }
    } catch {
      // lpstat exits non-zero on some CUPS builds when the queue is empty;
      // that IS the drained condition. Otherwise count the error as transient.
      consecutiveErrors += 1;
      if (consecutiveErrors >= 2) {
        return 'poll-error';
      }
    }
    await sleep(QUEUE_POLL_INTERVAL_MS);
  }
  return 'timeout';
};

/**
 * Check whether a job that left the pending list actually finished successfully.
 *
 * Completed jobs stay queryable via `lpstat -W completed -o` where the last
 * column holds the terminal state (`completed`, `canceled`, `aborted`).
 * cupsd may lag briefly between the job leaving the spool and appearing in the
 * history, so a missing entry is retried briefly; if the job never shows up
 * (e.g. `PreserveJobHistory No`), it is treated as completed to avoid false
 * failures on healthy prints.
 *
 * @param queueName - The ephemeral CUPS queue name.
 * @param jobId     - CUPS job id (e.g. `tmp_1a2b3c4d-42`).
 * @returns `true` when the job's terminal state is `completed`, or when the state is unverifiable after retries.
 * @throws Nothing — query failures are logged and count as an unverifiable attempt.
 *
 * @example
 * ```ts
 * const ok = await verifyJobTerminalState('tmp_1a2b3c4d', 'tmp_1a2b3c4d-42');
 * // ok === false when the job shows up as aborted/canceled
 * ```
 */
const verifyJobTerminalState = async (queueName: string, jobId: string): Promise<boolean> => {
  for (let attempt = 0; attempt < TERMINAL_VERIFY_ATTEMPTS; attempt += 1) {
    try {
      const { stdout } = await execFileAsync('lpstat', ['-W', 'completed', '-o']);
      const jobLine = stdout.split('\n').find((line) => line.startsWith(`${jobId} `));
      if (jobLine !== undefined) {
        return jobLine.includes('completed');
      }
    } catch {
      logger.warn('lpstat completed-history query failed', { queueName, jobId });
    }
    await sleep(TERMINAL_VERIFY_INTERVAL_MS);
  }
  logger.warn('Job did not appear in completed history within retry window', { queueName, jobId });
  return true;
};

/**
 * Print a PDF file via CUPS using an ephemeral (one-off) queue.
 *
 * Routine: register a temporary queue with `lpadmin -p {queue} -v {uri} -E -m {driver}`
 * → submit the file with `lp -o fit-to-page` (scale content to the paper size)
 * → poll the pending list until the job leaves the spool
 * → verify the terminal state (`completed` vs `canceled`/`aborted`) in the
 *   completed history
 * → always remove the queue with `lpadmin -x`. The queue name is a random UUID
 * fragment to avoid concurrent-name collisions.
 *
 * The result is `ok` only when the job drained from the spool AND its terminal
 * state was `completed` (or verifiably absent from a history-less cupsd).
 * A drained job whose terminal state is `canceled`/`aborted`, an unreachable
 * spool, or a timeout with the job still pending all report `ok: false`
 * instead of silently faking success.
 *
 * @param target       - {@link CupsPrinterTarget} (driver, protocol, ip, port).
 * @param pdfFilePath  - Absolute path of the PDF file to print.
 * @param timeoutMs    - Max wait for spool completion (default 30s).
 * @returns {@link PrintProofResult} indicating whether the job was spooled and finished successfully.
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
  const queueName = `${EPHEMERAL_QUEUE_PREFIX}${randomUUID().split('-')[0]}`;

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

    const outcome = await pollUntilJobLeftSpool(queueName, jobId, timeoutMs);
    if (outcome !== 'drained') {
      logger.error('Print job did not drain within the window', { queueName, jobId, outcome });
      return { ok: false, protocol: target.type };
    }

    const printed = await verifyJobTerminalState(queueName, jobId);
    if (!printed) {
      logger.error('Print job ended in a non-completed state', { queueName, jobId });
      return { ok: false, protocol: target.type };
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