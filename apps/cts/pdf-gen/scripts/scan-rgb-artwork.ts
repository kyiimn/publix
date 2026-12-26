/**
 * Operational RGB artwork scan (AD-7 / §9 #6).
 *
 * Uses the same EPS probe and PDF original inspection path as production.
 * Reads source files read-only and prints RGB vs undetermined failures
 * separately. Never modifies inputs or outputs.
 *
 * Dotfiles (entries whose name starts with `.`) are skipped intentionally.
 * `.ai` files are counted separately and reported as `skippedAi=N` because
 * AD-7 bypasses Ghostscript probing for Illustrator `.ai` artwork.
 *
 * Usage:
 *   pnpm vite-node scripts/scan-rgb-artwork.ts <file-or-directory> [...]
 *
 * @file scripts/scan-rgb-artwork.ts
 */

import type { Dirent, Stats } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import {
  ArtworkColorUndeterminedError,
  ArtworkRgbError,
  inspectArtworkFileRgb,
} from '@publix/pdf-renderer';

type ScanStatus = 'ok' | 'rgb' | 'undetermined' | 'error';

type ScanEntry = {
  filePath: string;
  status: ScanStatus;
  message?: string;
};

type CollectResult = {
  files: string[];
  skippedAi: number;
  errors: ScanEntry[];
};

/**
 * Records a filesystem or symlink error encountered while collecting artwork paths.
 *
 * @param result - Scan collector accumulator.
 * @param filePath - Path that failed.
 * @param error - Caught error value or diagnostic message.
 * @returns Nothing.
 * @throws This function does not throw.
 */
const recordCollectError = (result: CollectResult, filePath: string, error: unknown): void => {
  result.errors.push({
    filePath,
    status: 'error',
    message: error instanceof Error ? error.message : String(error),
  });
};

/**
 * Recursively collects `.eps` and `.pdf` artwork paths, skipping dotfiles,
 * counting `.ai` bypasses separately, guarding symlink cycles via an active
 * ancestor stack (`activeDirs`) while deduplicating already-visited canonical
 * directories via `visitedDirs`, and recording per-entry filesystem errors
 * without aborting the scan.
 *
 * @param target - File or directory path.
 * @param result - Accumulator for artwork paths, `.ai` skip count, and errors.
 * @param visitedDirs - Canonical directories already entered (prevents duplicate work).
 * @param activeDirs - Active recursion ancestor stack (detects true symlink cycles).
 * @param seenFiles - Canonical file paths already recorded (prevents duplicate inspection).
 * @returns Nothing.
 * @throws This function does not throw.
 */
const collectArtworkPaths = async (
  target: string,
  result: CollectResult,
  visitedDirs: Set<string>,
  activeDirs: Set<string>,
  seenFiles: Set<string>,
): Promise<void> => {
  let info: Stats;
  try {
    info = await lstat(target);
  } catch (error) {
    recordCollectError(result, target, error);
    return;
  }

  let effectiveIsDir = info.isDirectory();
  let canonicalDir: string | undefined;
  let canonicalFilePath: string | undefined;
  if (info.isSymbolicLink()) {
    try {
      const realTarget = await realpath(target);
      const realInfo = await lstat(realTarget);
      effectiveIsDir = realInfo.isDirectory();
      if (effectiveIsDir) {
        if (activeDirs.has(realTarget)) {
          recordCollectError(result, target, `Circular symlink detected (ancestor ${realTarget})`);
          return;
        }
        if (visitedDirs.has(realTarget)) return;
        canonicalDir = realTarget;
      } else {
        canonicalFilePath = realTarget;
      }
    } catch (error) {
      recordCollectError(result, target, error);
      return;
    }
  } else if (effectiveIsDir) {
    try {
      const realDir = await realpath(target);
      if (activeDirs.has(realDir) || visitedDirs.has(realDir)) return;
      canonicalDir = realDir;
    } catch (error) {
      recordCollectError(result, target, error);
      return;
    }
  } else {
    try {
      canonicalFilePath = await realpath(target);
    } catch (error) {
      recordCollectError(result, target, error);
      return;
    }
  }

  if (effectiveIsDir && canonicalDir !== undefined) {
    visitedDirs.add(canonicalDir);
    activeDirs.add(canonicalDir);
    try {
      let entries: Dirent[];
      try {
        entries = await readdir(target, { withFileTypes: true });
      } catch (error) {
        recordCollectError(result, target, error);
        return;
      }
      for (const entry of entries) {
        // Skip dotfiles/hidden directories intentionally.
        if (entry.name.startsWith('.')) continue;
        await collectArtworkPaths(join(target, entry.name), result, visitedDirs, activeDirs, seenFiles);
      }
    } finally {
      activeDirs.delete(canonicalDir);
    }
    return;
  }

  const canonicalExt = canonicalFilePath !== undefined ? extname(canonicalFilePath).toLowerCase() : '';
  const ext = canonicalExt.length > 0 ? canonicalExt : extname(target).toLowerCase();
  if (canonicalFilePath !== undefined && seenFiles.has(canonicalFilePath)) return;
  if (ext === '.eps' || ext === '.pdf') {
    if (canonicalFilePath !== undefined) seenFiles.add(canonicalFilePath);
    // Push canonical path when available so symlinks with mismatched extensions (e.g. ad.pdf -> real.eps)
    // are routed to the inspector matching their real target extension.
    result.files.push(canonicalExt.length > 0 && canonicalFilePath !== undefined ? canonicalFilePath : target);
  } else if (ext === '.ai') {
    if (canonicalFilePath !== undefined) seenFiles.add(canonicalFilePath);
    result.skippedAi++;
  }
};

/**
 * Inspects one EPS/PDF as production would (never throws; errors are returned in {@link ScanEntry}).
 *
 * @param filePath - Absolute artwork path.
 * @returns Scan status and message.
 * @throws This function does not throw.
 */
const inspectArtwork = async (filePath: string): Promise<ScanEntry> => {
  try {
    await inspectArtworkFileRgb(filePath);
    return { filePath, status: 'ok' };
  } catch (error) {
    if (error instanceof ArtworkRgbError) {
      return { filePath, status: 'rgb', message: error.message };
    }
    if (error instanceof ArtworkColorUndeterminedError) {
      return { filePath, status: 'undetermined', message: error.message };
    }
    return {
      filePath,
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

/**
 * CLI entry point — scans artwork and prints per-file classification.
 *
 * @returns Exit code 0 when clean, 1 when RGB/undetermined/error findings exist, 2 on usage error.
 * @throws This function does not throw.
 */
const main = async (): Promise<number> => {
  const targets = process.argv.slice(2);
  if (targets.length === 0) {
    process.stderr.write('Usage: pnpm vite-node scripts/scan-rgb-artwork.ts <file-or-directory> [...]\n');
    return 2;
  }
  const collected: CollectResult = { files: [], skippedAi: 0, errors: [] };
  const visitedDirs = new Set<string>();
  const activeDirs = new Set<string>();
  const seenFiles = new Set<string>();
  for (const target of targets) {
    await collectArtworkPaths(resolve(target), collected, visitedDirs, activeDirs, seenFiles);
  }
  collected.files.sort();

  const counts: Record<ScanStatus, number> = { ok: 0, rgb: 0, undetermined: 0, error: 0 };
  for (const entry of collected.errors) {
    counts.error++;
    process.stdout.write(`[ERROR] ${entry.filePath}${entry.message !== undefined ? ` — ${entry.message}` : ''}\n`);
  }
  for (const filePath of collected.files) {
    const entry = await inspectArtwork(filePath);
    counts[entry.status]++;
    const label = entry.status.toUpperCase();
    process.stdout.write(`[${label}] ${filePath}${entry.message !== undefined ? ` — ${entry.message}` : ''}\n`);
  }
  process.stdout.write(
    `\nScanned ${collected.files.length} file(s): ok=${counts.ok} rgb=${counts.rgb} undetermined=${counts.undetermined} error=${counts.error} skippedAi=${collected.skippedAi}\n`,
  );
  return counts.rgb > 0 || counts.undetermined > 0 || counts.error > 0 ? 1 : 0;
};

process.exitCode = await main();
